/**
 * Minimal iCalendar RRULE support for the schedules Codex automations use:
 * FREQ=DAILY|WEEKLY|MONTHLY with BYDAY, BYMONTHDAY, BYHOUR, BYMINUTE and an optional TZID.
 */

import { DISPLAY_TZ } from "@/lib/format";

const DAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"] as const;
const DAY_NAMES: Record<string, string> = { MO: "Mon", TU: "Tue", WE: "Wed", TH: "Thu", FR: "Fri", SA: "Sat", SU: "Sun" };

// Short labels for zones we show often; other zones use their IANA name.
const TZ_LABELS: Record<string, string> = { "Asia/Kolkata": "IST", "Asia/Calcutta": "IST", UTC: "UTC", "Etc/UTC": "UTC" };

/**
 * Zone for rules without a TZID. Codex writes such rules in the time zone of the PC it runs on,
 * so they must NOT be read in the server's zone (UTC on Vercel). The Codex agent pins the PC's zone
 * onto these rules; this is the fallback for rules stored before that, and for hand-entered rules.
 */
const DEFAULT_TZ = DISPLAY_TZ;

const dtf = new Map<string, Intl.DateTimeFormat>();
function isValidZone(tz: string) {
  try {
    zoneFormat(tz);
    return true;
  } catch {
    return false;
  }
}
function zoneFormat(tz: string) {
  let f = dtf.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-US", {
      timeZone: tz,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    });
    dtf.set(tz, f);
  }
  return f;
}

/** Offset of `tz` from UTC at instant `ms`, in ms (DST-aware). */
function offsetAt(tz: string, ms: number) {
  const p = Object.fromEntries(zoneFormat(tz).formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return wall - Math.floor(ms / 1000) * 1000;
}

/** UTC instant of a wall-clock time in `tz`. */
function wallToUtc(tz: string, y: number, m: number, d: number, h: number, min: number) {
  const wall = Date.UTC(y, m, d, h, min);
  let at = wall - offsetAt(tz, wall);
  at = wall - offsetAt(tz, at); // second pass settles DST transitions
  return at;
}

type Rule = {
  freq: "DAILY" | "WEEKLY" | "MONTHLY";
  byDay: string[];
  byMonthDay: number[];
  hour: number;
  minute: number;
  tz: string;
  tzLabel: string;
};

/** Adds TZID=<tz> to a rule that has none, so it keeps its meaning on a server in another zone. */
export function withTimeZone(raw: string, tz: string | undefined): string {
  if (!raw || !tz || /(^|;)TZID=/i.test(raw) || !/FREQ=/i.test(raw) || !isValidZone(tz)) return raw;
  return `${raw.replace(/;+$/, "")};TZID=${tz}`;
}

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
  const tz = parts.TZID && isValidZone(parts.TZID) ? parts.TZID : DEFAULT_TZ;
  return {
    freq,
    byDay: parts.BYDAY ? parts.BYDAY.split(",").map((d: string) => d.slice(-2).toUpperCase()) : [],
    byMonthDay: parts.BYMONTHDAY ? parts.BYMONTHDAY.split(",").map(Number).filter(Number.isFinite) : [],
    hour: Number(parts.BYHOUR ?? 0) || 0,
    minute: Number(parts.BYMINUTE ?? 0) || 0,
    tz,
    tzLabel: TZ_LABELS[tz] ?? tz,
  };
}

const ordinal = (n: number) => `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;

/** Human description, e.g. "Mon & Thu at 11:00 IST" or "1st & 15th monthly at 11:00 IST". */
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
  // "zoned" Date: its UTC fields equal the wall-clock fields in the rule's zone.
  const zonedNow = new Date(from + offsetAt(r.tz, from));
  for (let i = 0; i <= 70; i++) {
    const day = new Date(Date.UTC(zonedNow.getUTCFullYear(), zonedNow.getUTCMonth(), zonedNow.getUTCDate() + i * direction));
    if (!matches(r, day)) continue;
    const at = wallToUtc(r.tz, day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), r.hour, r.minute);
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
