/**
 * Calendar-date helpers.
 *
 * A chore is due on a calendar date in the household's local timezone, not at a
 * specific moment. Dates are therefore plain "YYYY-MM-DD" strings and every bit of
 * arithmetic happens on whole days counted from the epoch. JS `Date` is used only
 * through its UTC methods, so the device or Worker timezone can never move a date.
 */

/** A calendar date in "YYYY-MM-DD" form, in the household's local timezone. */
export type LocalDate = string;

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const MS_PER_DAY = 86_400_000;

export function daysInMonth(year: number, month: number): number {
  // Day 0 of the next month is the last day of `month` (1-based).
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isLocalDate(value: unknown): value is LocalDate {
  if (typeof value !== "string") return false;
  const m = DATE_RE.exec(value);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  return year >= 1970 && month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month);
}

export function assertLocalDate(value: unknown, label = "date"): asserts value is LocalDate {
  if (!isLocalDate(value)) {
    throw new RangeError(`Invalid ${label}: expected YYYY-MM-DD, got ${JSON.stringify(value)}`);
  }
}

function parts(date: LocalDate): [year: number, month: number, day: number] {
  assertLocalDate(date);
  return [Number(date.slice(0, 4)), Number(date.slice(5, 7)), Number(date.slice(8, 10))];
}

const pad2 = (n: number) => String(n).padStart(2, "0");

function format(year: number, month: number, day: number): LocalDate {
  return `${year}-${pad2(month)}-${pad2(day)}`;
}

/** Days since 1970-01-01. */
export function toEpochDay(date: LocalDate): number {
  const [y, m, d] = parts(date);
  return Date.UTC(y, m - 1, d) / MS_PER_DAY;
}

export function fromEpochDay(epochDay: number): LocalDate {
  const dt = new Date(epochDay * MS_PER_DAY);
  return format(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate());
}

export function addDays(date: LocalDate, days: number): LocalDate {
  return fromEpochDay(toEpochDay(date) + days);
}

/** Adds calendar months and clamps to the end of the month (Jan 31 + 1 month = Feb 28/29). */
export function addMonths(date: LocalDate, months: number): LocalDate {
  const [y, m, d] = parts(date);
  const monthIndex = y * 12 + (m - 1) + months;
  const year = Math.floor(monthIndex / 12);
  const month = monthIndex - year * 12 + 1;
  return format(year, month, Math.min(d, daysInMonth(year, month)));
}

/** Whole days from `from` to `to` (positive when `to` is later). */
export function diffDays(from: LocalDate, to: LocalDate): number {
  return toEpochDay(to) - toEpochDay(from);
}

export function compareDates(a: LocalDate, b: LocalDate): number {
  // Zero-padded ISO dates compare correctly as strings.
  return a < b ? -1 : a > b ? 1 : 0;
}

export function maxDate(a: LocalDate, b: LocalDate): LocalDate {
  return compareDates(a, b) >= 0 ? a : b;
}

/** 0 = Sunday … 6 = Saturday. */
export function dayOfWeek(date: LocalDate): number {
  return new Date(toEpochDay(date) * MS_PER_DAY).getUTCDay();
}

// ── Timezone ────────────────────────────────────────────────────────────────

export interface LocalParts {
  date: LocalDate;
  /** 0–23 */
  hour: number;
  /** 0 = Sunday … 6 = Saturday */
  dayOfWeek: number;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function formatterFor(timeZone: string): Intl.DateTimeFormat {
  let fmt = formatterCache.get(timeZone);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      hourCycle: "h23",
    });
    formatterCache.set(timeZone, fmt);
  }
  return fmt;
}

export function isValidTimeZone(timeZone: string): boolean {
  try {
    formatterFor(timeZone);
    return true;
  } catch {
    return false;
  }
}

/** The calendar date, hour and weekday of `instant` as seen in `timeZone` (IANA name). */
export function localParts(instant: Date, timeZone: string): LocalParts {
  const map: Record<string, string> = {};
  for (const p of formatterFor(timeZone).formatToParts(instant)) map[p.type] = p.value;
  const date = `${map.year}-${map.month}-${map.day}`;
  assertLocalDate(date, "local date");
  // Some engines print midnight as "24" even with h23; normalise it.
  const hour = Number(map.hour) % 24;
  return { date, hour, dayOfWeek: dayOfWeek(date) };
}

/** Today's calendar date in `timeZone`. */
export function todayIn(timeZone: string, now: Date = new Date()): LocalDate {
  return localParts(now, timeZone).date;
}
