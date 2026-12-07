/** Time zone for displayed times (schedules here run on IST). Inlined at build time. */
export const DISPLAY_TZ = process.env.NEXT_PUBLIC_DISPLAY_TIMEZONE || "Asia/Kolkata";

const nf = new Intl.NumberFormat("en-US");
const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

export function fmtNumber(n: number | null | undefined, opts: { compact?: boolean } = {}) {
  if (n === null || n === undefined || Number.isNaN(n)) return "—";
  return opts.compact && Math.abs(n) >= 10_000 ? compact.format(n) : nf.format(n);
}

export function fmtPct(fraction: number | null | undefined, digits = 1) {
  if (fraction === null || fraction === undefined) return "—";
  return `${(fraction * 100).toFixed(digits)}%`;
}

export function fmtPosition(p: number | null | undefined) {
  return p === null || p === undefined ? "—" : p.toFixed(1);
}

export function fmtDuration(ms: number | null | undefined) {
  if (ms === null || ms === undefined) return "—";
  if (ms < 1000) return `${ms} ms`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ${s % 60}s`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

export function fmtDate(d: Date | string | null | undefined) {
  if (!d) return "—";
  // Date-only strings (YYYY-MM-DD) are calendar dates: format them in UTC so they never shift a day.
  const dateOnly = typeof d === "string" && d.length === 10;
  const date = typeof d === "string" ? new Date(dateOnly ? `${d}T00:00:00Z` : d) : d;
  return date.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: dateOnly ? "UTC" : DISPLAY_TZ,
  });
}

export function fmtDateTime(d: Date | null | undefined) {
  if (!d) return "—";
  return d
    .toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: DISPLAY_TZ,
      timeZoneName: "short",
    })
    .replace("GMT+5:30", "IST");
}

export function timeAgo(d: Date | null | undefined, now = Date.now()) {
  if (!d) return "never";
  const s = Math.round((now - d.getTime()) / 1000);
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days < 30) return `${days} d ago`;
  return fmtDate(d);
}

export function daysSince(isoDate: string | null | undefined, now = Date.now()) {
  if (!isoDate) return null;
  return Math.floor((now - new Date(`${isoDate}T00:00:00Z`).getTime()) / 864e5);
}

/** "in 3 h", "in 2 d" for upcoming times. */
export function timeUntil(d: Date | null | undefined, now = Date.now()) {
  if (!d) return "—";
  const m = Math.round((d.getTime() - now) / 60000);
  if (m <= 0) return "due now";
  if (m < 60) return `in ${m} min`;
  const h = Math.round(m / 60);
  if (h < 36) return `in ${h} h`;
  return `in ${Math.round(h / 24)} d`;
}
