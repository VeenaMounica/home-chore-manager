import { describe, expect, it } from "vitest";
import { describeDueStatus, dueStatus, groupByDue, sortByUrgency } from "./status";

const today = "2026-12-17";

describe("dueStatus", () => {
  it("stays overdue for as many days as it's late (not just the due day)", () => {
    expect(dueStatus("2026-12-16", today)).toEqual({ kind: "overdue", daysOverdue: 1 });
    expect(dueStatus("2026-12-10", today)).toEqual({ kind: "overdue", daysOverdue: 7 });
  });

  it("classifies today and upcoming", () => {
    expect(dueStatus(today, today)).toEqual({ kind: "due_today" });
    expect(dueStatus("2026-12-18", today)).toEqual({ kind: "upcoming", daysUntil: 1 });
    expect(dueStatus("2027-01-01", today)).toEqual({ kind: "upcoming", daysUntil: 15 });
  });

  it("describes each status", () => {
    expect(describeDueStatus(dueStatus("2026-12-16", today))).toBe("1 day overdue");
    expect(describeDueStatus(dueStatus("2026-12-14", today))).toBe("3 days overdue");
    expect(describeDueStatus(dueStatus(today, today))).toBe("Due today");
    expect(describeDueStatus(dueStatus("2026-12-18", today))).toBe("Tomorrow");
    expect(describeDueStatus(dueStatus("2026-12-22", today))).toBe("In 5 days");
  });
});

describe("sorting and grouping", () => {
  const chores = [
    { title: "Sofa covers", nextDueDate: "2027-01-20" },
    { title: "Towels", nextDueDate: "2026-12-17" },
    { title: "Bedsheets", nextDueDate: "2026-12-15" },
    { title: "Hand towels", nextDueDate: "2026-12-17" },
    { title: "Pillowcases", nextDueDate: "2026-12-20" },
  ];

  it("sorts by due date, then title, without mutating the input", () => {
    const copy = [...chores];
    expect(sortByUrgency(chores).map((c) => c.title)).toEqual([
      "Bedsheets",
      "Hand towels",
      "Towels",
      "Pillowcases",
      "Sofa covers",
    ]);
    expect(chores).toEqual(copy);
  });

  it("groups into overdue / today / upcoming / later", () => {
    const g = groupByDue(chores, today, 14);
    expect(g.overdue.map((c) => c.title)).toEqual(["Bedsheets"]);
    expect(g.today.map((c) => c.title)).toEqual(["Hand towels", "Towels"]);
    expect(g.upcoming.map((c) => c.title)).toEqual(["Pillowcases"]);
    expect(g.later.map((c) => c.title)).toEqual(["Sofa covers"]);
  });
});
