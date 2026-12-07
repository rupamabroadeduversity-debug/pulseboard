/**
 * Minimal iCalendar RRULE support for the schedules Codex automations use:
 * FREQ=DAILY|WEEKLY|MONTHLY with BYDAY, BYMONTHDAY, BYHOUR, BYMINUTE and an optional TZID.
 */

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const DAY_NAMES: Record<string, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };

// Offsets in minutes for zones we see in practice. Unknown zones fall back to the server's local offset.
const TZ_OFFSETS: Record<string, number> = { "Asia/Kolkata": 330, "Asia/Calcutta": 330, UTC: 0, "Etc/UTC": 0 };
const TZ_LABELS: Record<string, string> = { "Asia/Kolkata": "IST", "Asia/Calcutta": "IST", UTC: "UTC", "Etc/UTC": "UTC" };

type Rule = {
  freq: "DAILY" | "WEEKLY" | "MONTHLY";
  byDay: string[];
  byMonthDay: number[];
  hour: number;
  minute: number;
  offsetMin: number;
  tzLabel: string;
};

export function parseRule(raw: string | null | undefined): Rule | null {
  if (!raw) return null;
  const parts = Object.fromEntries(
    raw
      .replace(/^RRULE:/i, "")
      .split(";")
      .map((kv) => kv.split("=") as [string, string])
      .filter(([k, v]) => k && v)
      .map(([k, v]) => [k.toUpperCase(), v]),
  );
  const freq = parts.FREQ?.toUpperCase();
  if (freq !== "DAILY" && freq !== "WEEKLY" && freq !== "MONTHLY") return null;
  const tz = parts.TZID;
  const localOffset = -new Date().getTimezoneOffset();
  return {
    freq,
    byDay: parts.BYDAY ? parts.BYDAY.split(",").map((d: string) => d.slice(-2).toUpperCase()) : [],
    byMonthDay: parts.BYMONTHDAY ? parts.BYMONTHDAY.split(",").map(Number).filter(Number.isFinite) : [],
    hour: Number(parts.BYHOUR ?? 0) || 0,
    minute: Number(parts.BYMINUTE ?? 0) || 0,
    offsetMin: tz && tz in TZ_OFFSETS ? TZ_OFFSETS[tz] : localOffset,
    tzLabel: tz ? (TZ_LABELS[tz] ?? tz) : "local time",
  };
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** Human description, e.g. "Mon & Thu at 11:00 local time" or "1st & 15th monthly at 11:00 IST". */
export function describeRule(raw: string | null | undefined): string {
  const r = parseRule(raw);
  if (!r) return raw ?? "";
  const time = `${String(r.hour).padStart(2, "0")}:${String(r.minute).padStart(2, "0")} ${r.tzLabel}`;
  const join = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} & ${xs.at(-1)}`);
  if (r.freq === "DAILY") return `Daily at ${time}`;
  if (r.freq === "WEEKLY") return `${r.byDay.length ? join(r.byDay.map((d) => DAY_NAMES[d] ?? d)) : "Weekly"} at ${time}`;
  return `${r.byMonthDay.length ? `${join(r.byMonthDay.map(ordinal))} monthly` : "Monthly"} at ${time}`;
}

function matches(r: Rule, zoned: Date) {
  if (r.freq === "WEEKLY" && r.byDay.length && !r.byDay.includes(DAY_CODES[zoned.getUTCDay()])) return false;
  if (r.freq === "MONTHLY" && r.byMonthDay.length && !r.byMonthDay.includes(zoned.getUTCDate())) return false;
  return true;
}

/** Scheduled occurrences around `from`, searching up to 70 days in the given direction. */
function occurrence(raw: string | null | undefined, from: number, direction: 1 | -1): Date | null {
  const r = parseRule(raw);
  if (!r) return null;
  const offsetMs = r.offsetMin * 60_000;
  // Work in "zoned" time: UTC fields of this Date equal wall-clock fields in the rule's zone.
  const zonedNow = new Date(from + offsetMs);
  for (let i = 0; i <= 70; i++) {
    const day = new Date(Date.UTC(zonedNow.getUTCFullYear(), zonedNow.getUTCMonth(), zonedNow.getUTCDate() + i * direction));
    if (!matches(r, day)) continue;
    const at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), r.hour, r.minute) - offsetMs;
    if (direction === 1 ? at > from : at <= from) return new Date(at);
  }
  return null;
}

export const nextRun = (rule: string | null | undefined, from = Date.now()) => occurrence(rule, from, 1);
export const previousRun = (rule: string | null | undefined, from = Date.now()) => occurrence(rule, from, -1);

/**
 * A run is "missed" when its latest scheduled time is more than `graceMs` ago and no run
 * started within an hour before that time (Codex adds a few minutes of jitter).
 */
export function missedRun(
  rule: string | null | undefined,
  lastRunAt: Date | null | undefined,
  now = Date.now(),
  graceMs = 3 * 3600_000,
): Date | null {
  const prev = previousRun(rule, now);
  if (!prev || now - prev.getTime() < graceMs) return null;
  if (lastRunAt && lastRunAt.getTime() >= prev.getTime() - 3600_000) return null;
  return prev;
}
