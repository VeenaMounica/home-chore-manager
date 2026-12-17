import { describe, expect, it } from "vitest";
import {
  addDays,
  addMonths,
  dayOfWeek,
  diffDays,
  isLocalDate,
  isValidTimeZone,
  localParts,
  todayIn,
} from "./date";

describe("isLocalDate", () => {
  it.each(["2026-12-17", "2024-02-29", "1970-01-01"])("accepts %s", (d) => {
    expect(isLocalDate(d)).toBe(true);
  });
  it.each(["2026-02-29", "2026-13-01", "2026-00-10", "2026-1-5", "2026-12-17T00:00", "", 20261217, null])(
    "rejects %s",
    (d) => {
      expect(isLocalDate(d)).toBe(false);
    },
  );
});

describe("day arithmetic", () => {
  it("crosses month and year boundaries", () => {
    expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(addDays("2024-02-28", 1)).toBe("2024-02-29");
  });

  it("is not affected by DST changes (always whole days)", () => {
    // Europe switches to summer time on 2026-03-29 and back on 2026-10-25.
    expect(addDays("2026-03-28", 1)).toBe("2026-03-29");
    expect(addDays("2026-03-29", 1)).toBe("2026-03-30");
    expect(addDays("2026-10-24", 7)).toBe("2026-10-31");
  });

  it("diffDays is signed", () => {
    expect(diffDays("2026-12-17", "2026-12-20")).toBe(3);
    expect(diffDays("2026-12-20", "2026-12-17")).toBe(-3);
    expect(diffDays("2026-12-31", "2027-01-01")).toBe(1);
  });

  it("dayOfWeek: 0 = Sunday", () => {
    expect(dayOfWeek("2026-12-17")).toBe(4); // Thursday
    expect(dayOfWeek("2026-12-20")).toBe(0); // Sunday
  });

  it("throws on invalid input", () => {
    expect(() => addDays("2026-02-30", 1)).toThrow(RangeError);
  });
});

describe("addMonths", () => {
  it("adds plain months", () => {
    expect(addMonths("2026-01-15", 1)).toBe("2026-02-15");
    expect(addMonths("2026-11-15", 3)).toBe("2027-02-15");
  });

  it("clamps to the end of the month instead of overflowing", () => {
    expect(addMonths("2026-01-31", 1)).toBe("2026-02-28");
    expect(addMonths("2024-01-31", 1)).toBe("2024-02-29");
    expect(addMonths("2026-03-31", 1)).toBe("2026-04-30");
    expect(addMonths("2026-08-31", 6)).toBe("2027-02-28");
  });

  it("supports negative months", () => {
    expect(addMonths("2026-03-31", -1)).toBe("2026-02-28");
    expect(addMonths("2026-01-10", -1)).toBe("2025-12-10");
  });
});

describe("timezone", () => {
  it("returns the household-local date, not the UTC date", () => {
    // 23:30 UTC on Dec 16 is already 00:30 on Dec 17 in Berlin (UTC+1).
    const instant = new Date("2026-12-16T23:30:00Z");
    expect(todayIn("Europe/Berlin", instant)).toBe("2026-12-17");
    expect(todayIn("UTC", instant)).toBe("2026-12-16");
    expect(todayIn("America/New_York", instant)).toBe("2026-12-16");
    expect(todayIn("Asia/Kolkata", new Date("2026-12-16T18:45:00Z"))).toBe("2026-12-17");
  });

  it("reports the local hour across the spring-forward DST change", () => {
    // Berlin: 2026-03-29 02:00 CET jumps to 03:00 CEST (01:00 UTC).
    expect(localParts(new Date("2026-03-29T00:30:00Z"), "Europe/Berlin").hour).toBe(1);
    expect(localParts(new Date("2026-03-29T01:30:00Z"), "Europe/Berlin").hour).toBe(3);
    // 07:00 local = 06:00 UTC in winter, 05:00 UTC in summer.
    expect(localParts(new Date("2026-12-17T06:00:00Z"), "Europe/Berlin").hour).toBe(7);
    expect(localParts(new Date("2026-07-01T05:00:00Z"), "Europe/Berlin").hour).toBe(7);
  });

  it("reports midnight as hour 0 and gives the weekday", () => {
    const p = localParts(new Date("2026-12-19T23:00:00Z"), "Europe/Berlin");
    expect(p).toEqual({ date: "2026-12-20", hour: 0, dayOfWeek: 0 });
  });

  it("validates timezone names", () => {
    expect(isValidTimeZone("Europe/Berlin")).toBe(true);
    expect(isValidTimeZone("Mars/Olympus_Mons")).toBe(false);
  });
});
