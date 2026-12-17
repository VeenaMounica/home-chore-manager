/**
 * Recurrence rules. The next due date always counts from the date the chore was
 * actually completed: washing the bedsheets 2 days late pushes the next wash back
 * by 2 days too.
 *
 * Everything here is a pure function over a small `ScheduleState`, so the Worker
 * (writing to D1) and the app (optimistic updates) compute exactly the same thing.
 */
import { addDays, addMonths, assertLocalDate, compareDates, maxDate, type LocalDate } from "./date";

export type IntervalUnit = "day" | "week" | "month";

export interface Interval {
  unit: IntervalUnit;
  count: number;
}

export const INTERVAL_UNITS: readonly IntervalUnit[] = ["day", "week", "month"];
export const MAX_INTERVAL_COUNT = 365;

export const PRESETS = {
  daily: { unit: "day", count: 1 },
  weekly: { unit: "week", count: 1 },
  biweekly: { unit: "week", count: 2 },
  monthly: { unit: "month", count: 1 },
} as const satisfies Record<string, Interval>;

export type PresetName = keyof typeof PRESETS;

export class ScheduleError extends Error {
  override name = "ScheduleError";
}

export function isValidInterval(value: unknown): value is Interval {
  if (typeof value !== "object" || value === null) return false;
  const { unit, count } = value as Record<string, unknown>;
  return (
    INTERVAL_UNITS.includes(unit as IntervalUnit) &&
    Number.isInteger(count) &&
    (count as number) >= 1 &&
    (count as number) <= MAX_INTERVAL_COUNT
  );
}

export function assertInterval(value: unknown): asserts value is Interval {
  if (!isValidInterval(value)) {
    throw new ScheduleError(
      `Invalid interval: expected {unit: day|week|month, count: 1–${MAX_INTERVAL_COUNT}}, got ${JSON.stringify(value)}`,
    );
  }
}

/** The preset name for an interval, or null if it's a custom interval. */
export function presetOf(interval: Interval): PresetName | null {
  for (const [name, preset] of Object.entries(PRESETS) as [PresetName, Interval][]) {
    if (preset.unit === interval.unit && preset.count === interval.count) return name;
  }
  return null;
}

export function addInterval(date: LocalDate, interval: Interval): LocalDate {
  assertInterval(interval);
  switch (interval.unit) {
    case "day":
      return addDays(date, interval.count);
    case "week":
      return addDays(date, interval.count * 7);
    case "month":
      return addMonths(date, interval.count);
  }
}

/** "Daily", "Weekly", "Every 2 weeks", "Every 10 days", "Monthly", "Every 3 months". */
export function describeInterval(interval: Interval): string {
  assertInterval(interval);
  const { unit, count } = interval;
  if (count === 1) return unit === "day" ? "Daily" : unit === "week" ? "Weekly" : "Monthly";
  return `Every ${count} ${unit}s`;
}

// ── Schedule state transitions ─────────────────────────────────────────────

export interface ScheduleState {
  nextDueDate: LocalDate;
  lastCompletedOn: LocalDate | null;
}

export type InitialScheduleOptions =
  | { today: LocalDate; lastDoneOn: LocalDate; firstDueOn?: never }
  | { today: LocalDate; firstDueOn?: LocalDate; lastDoneOn?: never };

/**
 * Schedule for a brand-new chore.
 * - With `lastDoneOn`, the next due date is that date + interval (it may already be overdue).
 * - Otherwise the chore is due on `firstDueOn`, which defaults to today.
 */
export function initialSchedule(interval: Interval, opts: InitialScheduleOptions): ScheduleState {
  assertInterval(interval);
  assertLocalDate(opts.today, "today");
  if (opts.lastDoneOn !== undefined && opts.firstDueOn !== undefined) {
    throw new ScheduleError("Give either lastDoneOn or firstDueOn, not both");
  }
  if (opts.lastDoneOn !== undefined) {
    assertNotFuture(opts.lastDoneOn, opts.today, "lastDoneOn");
    return { nextDueDate: addInterval(opts.lastDoneOn, interval), lastCompletedOn: opts.lastDoneOn };
  }
  const firstDue = opts.firstDueOn ?? opts.today;
  assertLocalDate(firstDue, "firstDueOn");
  return { nextDueDate: firstDue, lastCompletedOn: null };
}

/**
 * Records a completion on `completedOn` (today or earlier).
 * Backfilling a date older than the latest completion only adds history; the
 * schedule still follows the most recent completion.
 */
export function applyCompletion(
  state: ScheduleState,
  interval: Interval,
  completedOn: LocalDate,
  today: LocalDate,
): ScheduleState {
  assertNotFuture(completedOn, today, "completedOn");
  if (state.lastCompletedOn !== null && compareDates(completedOn, state.lastCompletedOn) < 0) {
    return state;
  }
  return { nextDueDate: addInterval(completedOn, interval), lastCompletedOn: completedOn };
}

export interface RemovedCompletion {
  completedOn: LocalDate;
  /** The chore's nextDueDate just before this completion was recorded. */
  dueDate: LocalDate;
}

/**
 * Undoes a completion.
 * - If it was the completion the schedule is based on, the exact previous due
 *   date is restored and `lastCompletedOn` falls back to the newest remaining one.
 * - If it was an older backfilled entry, the schedule doesn't change.
 */
export function undoCompletion(
  state: ScheduleState,
  removed: RemovedCompletion,
  latestRemaining: LocalDate | null,
): ScheduleState {
  assertLocalDate(removed.completedOn, "completedOn");
  assertLocalDate(removed.dueDate, "dueDate");
  if (state.lastCompletedOn === null || removed.completedOn !== state.lastCompletedOn) return state;
  // Another completion on the same day still anchors the schedule.
  if (latestRemaining !== null && latestRemaining === removed.completedOn) return state;
  return { nextDueDate: removed.dueDate, lastCompletedOn: latestRemaining };
}

/** Skip this cycle without logging a completion: next due = max(today, due) + interval. */
export function skipCycle(state: ScheduleState, interval: Interval, today: LocalDate): ScheduleState {
  assertLocalDate(today, "today");
  return { ...state, nextDueDate: addInterval(maxDate(today, state.nextDueDate), interval) };
}

/** Push the due date back: next due = max(today, due) + days. */
export function postpone(state: ScheduleState, days: number, today: LocalDate): ScheduleState {
  assertLocalDate(today, "today");
  if (!Number.isInteger(days) || days < 1 || days > MAX_INTERVAL_COUNT) {
    throw new ScheduleError(`Invalid postpone days: ${days}`);
  }
  return { ...state, nextDueDate: addDays(maxDate(today, state.nextDueDate), days) };
}

/**
 * After the interval is edited, recalculate from the last completion. A chore
 * that has never been done keeps its current due date.
 */
export function rescheduleForInterval(state: ScheduleState, interval: Interval): ScheduleState {
  assertInterval(interval);
  if (state.lastCompletedOn === null) return state;
  return { ...state, nextDueDate: addInterval(state.lastCompletedOn, interval) };
}

function assertNotFuture(date: LocalDate, today: LocalDate, label: string): void {
  assertLocalDate(date, label);
  assertLocalDate(today, "today");
  if (compareDates(date, today) > 0) {
    throw new ScheduleError(`${label} (${date}) can't be in the future (today is ${today})`);
  }
}
