import { describe, expect, it } from "vitest";
import {
  PRESETS,
  ScheduleError,
  addInterval,
  applyCompletion,
  describeInterval,
  initialSchedule,
  isValidInterval,
  postpone,
  presetOf,
  rescheduleForInterval,
  skipCycle,
  undoCompletion,
  type Interval,
  type ScheduleState,
} from "./recurrence";

const days = (count: number): Interval => ({ unit: "day", count });
const weeks = (count: number): Interval => ({ unit: "week", count });
const months = (count: number): Interval => ({ unit: "month", count });

describe("intervals", () => {
  it("maps presets to unit × count", () => {
    expect(addInterval("2026-12-17", PRESETS.daily)).toBe("2026-12-18");
    expect(addInterval("2026-12-17", PRESETS.weekly)).toBe("2026-12-24");
    expect(addInterval("2026-12-17", PRESETS.biweekly)).toBe("2026-12-31");
    expect(addInterval("2026-12-17", PRESETS.monthly)).toBe("2027-01-17");
  });

  it("supports custom intervals", () => {
    expect(addInterval("2026-12-17", days(10))).toBe("2026-12-27");
    expect(addInterval("2026-12-17", months(3))).toBe("2027-03-17");
    expect(addInterval("2026-11-30", months(3))).toBe("2027-02-28");
  });

  it("recognises presets and describes intervals", () => {
    expect(presetOf(weeks(2))).toBe("biweekly");
    expect(presetOf(days(4))).toBeNull();
    expect(describeInterval(days(1))).toBe("Daily");
    expect(describeInterval(weeks(1))).toBe("Weekly");
    expect(describeInterval(weeks(2))).toBe("Every 2 weeks");
    expect(describeInterval(days(10))).toBe("Every 10 days");
    expect(describeInterval(months(3))).toBe("Every 3 months");
  });

  it.each([
    { unit: "day", count: 0 },
    { unit: "day", count: 1.5 },
    { unit: "week", count: 366 },
    { unit: "year", count: 1 },
    null,
    "weekly",
  ])("rejects invalid interval %j", (value) => {
    expect(isValidInterval(value)).toBe(false);
    expect(() => addInterval("2026-12-17", value as Interval)).toThrow(ScheduleError);
  });
});

describe("initialSchedule", () => {
  const today = "2026-12-17";

  it("defaults to due today when nothing is known", () => {
    expect(initialSchedule(weeks(1), { today })).toEqual({ nextDueDate: today, lastCompletedOn: null });
  });

  it("uses an explicit first due date", () => {
    expect(initialSchedule(weeks(1), { today, firstDueOn: "2026-12-20" })).toEqual({
      nextDueDate: "2026-12-20",
      lastCompletedOn: null,
    });
  });

  it("schedules from when it was last done (can already be overdue)", () => {
    expect(initialSchedule(weeks(2), { today, lastDoneOn: "2026-12-10" })).toEqual({
      nextDueDate: "2026-12-24",
      lastCompletedOn: "2026-12-10",
    });
    expect(initialSchedule(weeks(1), { today, lastDoneOn: "2026-12-01" }).nextDueDate).toBe("2026-12-08");
  });

  it("rejects a last-done date in the future, or both options at once", () => {
    expect(() => initialSchedule(weeks(1), { today, lastDoneOn: "2026-12-18" })).toThrow(ScheduleError);
    expect(() =>
      initialSchedule(weeks(1), { today, lastDoneOn: "2026-12-10", firstDueOn: "2026-12-20" } as never),
    ).toThrow(ScheduleError);
  });
});

describe("applyCompletion: next due counts from the completion date", () => {
  const bedsheets = weeks(2);
  const dueDec1: ScheduleState = { nextDueDate: "2026-12-01", lastCompletedOn: "2026-11-17" };

  it("on time → next due exactly one interval later", () => {
    expect(applyCompletion(dueDec1, bedsheets, "2026-12-01", "2026-12-01")).toEqual({
      nextDueDate: "2026-12-15",
      lastCompletedOn: "2026-12-01",
    });
  });

  it("2 days late → next due shifts 2 days later", () => {
    expect(applyCompletion(dueDec1, bedsheets, "2026-12-03", "2026-12-03").nextDueDate).toBe("2026-12-17");
  });

  it("early → next due moves earlier too", () => {
    expect(applyCompletion(dueDec1, bedsheets, "2026-11-28", "2026-11-28").nextDueDate).toBe("2026-12-12");
  });

  it("backdated ('Done on…') counts from the backdated date", () => {
    // Opened the app on the 5th, but actually washed them on the 3rd.
    expect(applyCompletion(dueDec1, bedsheets, "2026-12-03", "2026-12-05")).toEqual({
      nextDueDate: "2026-12-17",
      lastCompletedOn: "2026-12-03",
    });
  });

  it("backfilling an older date than the latest completion keeps the schedule", () => {
    const state: ScheduleState = { nextDueDate: "2026-12-17", lastCompletedOn: "2026-12-03" };
    expect(applyCompletion(state, bedsheets, "2026-11-20", "2026-12-05")).toBe(state);
  });

  it("completing twice on the same day is stable", () => {
    const once = applyCompletion(dueDec1, bedsheets, "2026-12-03", "2026-12-03");
    expect(applyCompletion(once, bedsheets, "2026-12-03", "2026-12-03")).toEqual(once);
  });

  it("monthly chore done on the 31st clamps to the end of next month", () => {
    const sofa: ScheduleState = { nextDueDate: "2027-01-30", lastCompletedOn: "2026-12-30" };
    expect(applyCompletion(sofa, months(1), "2027-01-31", "2027-01-31").nextDueDate).toBe("2027-02-28");
  });

  it("rejects completions in the future", () => {
    expect(() => applyCompletion(dueDec1, bedsheets, "2026-12-04", "2026-12-03")).toThrow(ScheduleError);
  });
});

describe("undoCompletion", () => {
  const interval = weeks(1);
  const before: ScheduleState = { nextDueDate: "2026-12-10", lastCompletedOn: "2026-12-03" };

  it("restores the exact previous state after undoing the latest completion", () => {
    const after = applyCompletion(before, interval, "2026-12-12", "2026-12-12");
    const undone = undoCompletion(
      after,
      { completedOn: "2026-12-12", dueDate: before.nextDueDate },
      "2026-12-03",
    );
    expect(undone).toEqual(before);
  });

  it("restores a postponed due date exactly (not recomputed)", () => {
    const postponed = postpone(before, 3, "2026-12-08"); // due 12-13
    const after = applyCompletion(postponed, interval, "2026-12-13", "2026-12-13");
    expect(
      undoCompletion(after, { completedOn: "2026-12-13", dueDate: postponed.nextDueDate }, "2026-12-03"),
    ).toEqual(postponed);
  });

  it("undoing the only completion leaves lastCompletedOn empty", () => {
    const fresh: ScheduleState = { nextDueDate: "2026-12-17", lastCompletedOn: null };
    const after = applyCompletion(fresh, interval, "2026-12-17", "2026-12-17");
    expect(undoCompletion(after, { completedOn: "2026-12-17", dueDate: "2026-12-17" }, null)).toEqual(fresh);
  });

  it("removing an older backfilled entry doesn't change the schedule", () => {
    const state: ScheduleState = { nextDueDate: "2026-12-19", lastCompletedOn: "2026-12-12" };
    expect(undoCompletion(state, { completedOn: "2026-11-20", dueDate: "2026-11-21" }, "2026-12-12")).toBe(
      state,
    );
  });

  it("a second completion on the same day still anchors the schedule", () => {
    const state: ScheduleState = { nextDueDate: "2026-12-19", lastCompletedOn: "2026-12-12" };
    expect(undoCompletion(state, { completedOn: "2026-12-12", dueDate: "2026-12-19" }, "2026-12-12")).toBe(
      state,
    );
  });
});

describe("skipCycle and postpone", () => {
  const interval = weeks(1);
  const today = "2026-12-17";

  it("skipping an overdue chore counts from today", () => {
    const state: ScheduleState = { nextDueDate: "2026-12-14", lastCompletedOn: "2026-12-07" };
    expect(skipCycle(state, interval, today)).toEqual({
      nextDueDate: "2026-12-24",
      lastCompletedOn: "2026-12-07",
    });
  });

  it("skipping an upcoming chore skips that occurrence", () => {
    const state: ScheduleState = { nextDueDate: "2026-12-20", lastCompletedOn: "2026-12-13" };
    expect(skipCycle(state, interval, today).nextDueDate).toBe("2026-12-27");
  });

  it("postpone pushes from today (overdue) or from the due date (upcoming)", () => {
    expect(postpone({ nextDueDate: "2026-12-14", lastCompletedOn: null }, 3, today).nextDueDate).toBe(
      "2026-12-20",
    );
    expect(postpone({ nextDueDate: "2026-12-19", lastCompletedOn: null }, 1, today).nextDueDate).toBe(
      "2026-12-20",
    );
  });

  it("rejects invalid postpone days", () => {
    const state: ScheduleState = { nextDueDate: today, lastCompletedOn: null };
    expect(() => postpone(state, 0, today)).toThrow(ScheduleError);
    expect(() => postpone(state, 1.5, today)).toThrow(ScheduleError);
  });
});

describe("rescheduleForInterval", () => {
  it("recomputes from the last completion", () => {
    const state: ScheduleState = { nextDueDate: "2026-12-24", lastCompletedOn: "2026-12-10" };
    expect(rescheduleForInterval(state, days(3))).toEqual({
      nextDueDate: "2026-12-13",
      lastCompletedOn: "2026-12-10",
    });
  });

  it("keeps the due date of a chore that was never done", () => {
    const state: ScheduleState = { nextDueDate: "2026-12-20", lastCompletedOn: null };
    expect(rescheduleForInterval(state, months(1))).toBe(state);
  });
});
