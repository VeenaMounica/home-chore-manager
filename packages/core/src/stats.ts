/**
 * Rhythm detection: how often a chore actually gets done, compared with how
 * often it's set to. When the two drift apart, the app can offer to match the
 * schedule to real life, so it stops nagging about chores that are fine.
 */
import { compareDates, diffDays, type LocalDate } from "./date";
import type { Interval } from "./recurrence";

const DAYS_PER_MONTH = 30.44;

/** Approximate length of an interval in days (months count as 30.44). */
export function intervalDays(interval: Interval): number {
  switch (interval.unit) {
    case "day":
      return interval.count;
    case "week":
      return interval.count * 7;
    case "month":
      return interval.count * DAYS_PER_MONTH;
  }
}

/** The tidiest interval for a gap of `days`: whole months, then whole weeks, then days. */
export function intervalForDays(days: number): Interval {
  const d = Math.max(1, Math.round(days));
  const months = Math.round(d / DAYS_PER_MONTH);
  if (months >= 1 && Math.abs(d - months * DAYS_PER_MONTH) <= 2) return { unit: "month", count: months };
  if (d >= 7 && d % 7 === 0) return { unit: "week", count: d / 7 };
  return { unit: "day", count: d };
}

export interface Rhythm {
  /** Gaps (in days) between the recent completions used, oldest first. */
  gaps: number[];
  /** Median gap, or null with fewer than `minGaps` gaps. */
  typicalDays: number | null;
  /** A better-fitting interval, or null when the current one fits (or there isn't enough history). */
  suggestion: Interval | null;
}

export interface RhythmOptions {
  /** How many of the most recent gaps to look at. Default 6. */
  recent?: number;
  /** Gaps needed before saying anything. Default 3. */
  minGaps?: number;
}

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
};

/**
 * Looks at the gaps between recent completions. Uses the median so one holiday
 * or one rushed week doesn't swing it. Only suggests a change when the typical
 * gap differs from the set interval by at least 25% and at least 2 days.
 */
export function rhythmOf(completedOn: readonly LocalDate[], interval: Interval, opts: RhythmOptions = {}): Rhythm {
  const recent = opts.recent ?? 6;
  const minGaps = opts.minGaps ?? 3;
  const dates = [...new Set(completedOn)].sort(compareDates).slice(-(recent + 1));
  const gaps = dates.slice(1).map((d, i) => diffDays(dates[i]!, d));
  if (gaps.length < minGaps) return { gaps, typicalDays: null, suggestion: null };

  const typicalDays = median(gaps);
  const setDays = intervalDays(interval);
  const diff = Math.abs(typicalDays - setDays);
  if (diff < 2 || diff / setDays < 0.25) return { gaps, typicalDays, suggestion: null };

  const suggestion = intervalForDays(typicalDays);
  const same = suggestion.unit === interval.unit && suggestion.count === interval.count;
  return { gaps, typicalDays, suggestion: same ? null : suggestion };
}
