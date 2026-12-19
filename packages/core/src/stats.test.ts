import { describe, expect, it } from "vitest";
import { intervalDays, intervalForDays, rhythmOf } from "./stats";

const fiveDays = { unit: "day", count: 5 } as const;

describe("intervalDays / intervalForDays", () => {
  it("measures intervals in days", () => {
    expect(intervalDays({ unit: "day", count: 3 })).toBe(3);
    expect(intervalDays({ unit: "week", count: 2 })).toBe(14);
    expect(intervalDays({ unit: "month", count: 1 })).toBeCloseTo(30.44);
  });

  it("picks the tidiest interval", () => {
    expect(intervalForDays(7)).toEqual({ unit: "week", count: 1 });
    expect(intervalForDays(14)).toEqual({ unit: "week", count: 2 });
    expect(intervalForDays(30)).toEqual({ unit: "month", count: 1 });
    expect(intervalForDays(61)).toEqual({ unit: "month", count: 2 });
    expect(intervalForDays(6.4)).toEqual({ unit: "day", count: 6 });
    expect(intervalForDays(0.2)).toEqual({ unit: "day", count: 1 });
  });
});

describe("rhythmOf", () => {
  it("says nothing without enough history", () => {
    expect(rhythmOf(["2026-12-01", "2026-12-08", "2026-12-15"], fiveDays)).toEqual({
      gaps: [7, 7],
      typicalDays: null,
      suggestion: null,
    });
  });

  it("suggests a weekly schedule for 5-day towels that really get done weekly", () => {
    const r = rhythmOf(["2026-11-17", "2026-11-24", "2026-12-01", "2026-12-08", "2026-12-15"], fiveDays);
    expect(r.typicalDays).toBe(7);
    expect(r.suggestion).toEqual({ unit: "week", count: 1 });
  });

  it("keeps the schedule when real life roughly matches", () => {
    const r = rhythmOf(["2026-12-01", "2026-12-06", "2026-12-12", "2026-12-17"], fiveDays);
    expect(r.typicalDays).toBe(5);
    expect(r.suggestion).toBeNull();
  });

  it("ignores small absolute drifts on short intervals", () => {
    // Every 3 days vs every 2 is 50% off but only 1 day: not worth a nudge.
    const r = rhythmOf(["2026-12-01", "2026-12-04", "2026-12-07", "2026-12-10"], { unit: "day", count: 2 });
    expect(r.suggestion).toBeNull();
  });

  it("uses the median, so one long gap doesn't swing it", () => {
    const r = rhythmOf(["2026-11-01", "2026-11-06", "2026-11-11", "2026-12-01", "2026-12-06"], fiveDays);
    expect(r.gaps).toEqual([5, 5, 20, 5]);
    expect(r.typicalDays).toBe(5);
    expect(r.suggestion).toBeNull();
  });

  it("only looks at recent completions and ignores duplicates and order", () => {
    const old = ["2026-01-01", "2026-01-02", "2026-01-03", "2026-01-04"];
    const recent = ["2026-12-15", "2026-12-01", "2026-11-17", "2026-12-15", "2026-11-03"];
    const r = rhythmOf([...old, ...recent], { unit: "week", count: 1 }, { recent: 3 });
    expect(r.gaps).toEqual([14, 14, 14]);
    expect(r.suggestion).toEqual({ unit: "week", count: 2 });
  });

  it("suggests months for long gaps", () => {
    const r = rhythmOf(["2026-08-01", "2026-09-30", "2026-11-29", "2027-01-28"], { unit: "month", count: 1 });
    expect(r.typicalDays).toBe(60);
    expect(r.suggestion).toEqual({ unit: "month", count: 2 });
  });
});
