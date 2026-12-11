/**
 * Date-only helpers. Study dates are calendar days ("YYYY-MM-DD") in the learner's timezone,
 * represented internally as UTC-midnight Date objects (matching PostgreSQL DATE columns).
 */

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
export const MS_PER_DAY = 86_400_000;

export function isValidDateOnly(s: string): boolean {
  const m = DATE_RE.exec(s);
  if (!m) return false;
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
  return d.toISOString().slice(0, 10) === s;
}

/** "2026-12-01" → Date(2026-12-01T00:00:00Z). Throws on invalid input. */
export function parseDateOnly(s: string): Date {
  if (!isValidDateOnly(s)) throw new RangeError(`Invalid date "${s}" (expected YYYY-MM-DD)`);
  return new Date(`${s}T00:00:00.000Z`);
}

export function formatDateOnly(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function isValidTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** The calendar date "now" in the given IANA timezone, as YYYY-MM-DD. */
export function todayInTimeZone(timeZone: string, now: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: isValidTimeZone(timeZone) ? timeZone : "UTC",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

export function addDays(dateOnly: string, days: number): string {
  return formatDateOnly(new Date(parseDateOnly(dateOnly).getTime() + days * MS_PER_DAY));
}

/** Whole days from a to b (b − a). */
export function diffDays(a: string, b: string): number {
  return Math.round((parseDateOnly(b).getTime() - parseDateOnly(a).getTime()) / MS_PER_DAY);
}

/** 0 = Sunday … 6 = Saturday. */
export function weekdayOf(dateOnly: string): number {
  return parseDateOnly(dateOnly).getUTCDay();
}

/** Inclusive range of dates from start to end. */
export function dateRange(start: string, end: string): string[] {
  const n = diffDays(start, end);
  const out: string[] = [];
  for (let i = 0; i <= n; i++) out.push(addDays(start, i));
  return out;
}

/** ISO week start (Monday) for a date. */
export function weekStart(dateOnly: string): string {
  const wd = weekdayOf(dateOnly);
  return addDays(dateOnly, wd === 0 ? -6 : 1 - wd);
}
