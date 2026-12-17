/** Due-status classification and grouping, shared by the Today screen and the email digest. */
import { compareDates, diffDays, type LocalDate } from "./date";

export type DueStatus =
  | { kind: "overdue"; daysOverdue: number }
  | { kind: "due_today" }
  | { kind: "upcoming"; daysUntil: number };

export function dueStatus(nextDueDate: LocalDate, today: LocalDate): DueStatus {
  const delta = diffDays(today, nextDueDate);
  if (delta < 0) return { kind: "overdue", daysOverdue: -delta };
  if (delta === 0) return { kind: "due_today" };
  return { kind: "upcoming", daysUntil: delta };
}

/** Short label for a row: "3 days overdue", "Due today", "Tomorrow", "In 5 days". */
export function describeDueStatus(status: DueStatus): string {
  switch (status.kind) {
    case "overdue":
      return status.daysOverdue === 1 ? "1 day overdue" : `${status.daysOverdue} days overdue`;
    case "due_today":
      return "Due today";
    case "upcoming":
      return status.daysUntil === 1 ? "Tomorrow" : `In ${status.daysUntil} days`;
  }
}

interface Dated {
  nextDueDate: LocalDate;
  title: string;
}

/** Most urgent first (earliest due), then alphabetical. Doesn't mutate the input. */
export function sortByUrgency<T extends Dated>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) => compareDates(a.nextDueDate, b.nextDueDate) || a.title.localeCompare(b.title),
  );
}

export interface DueGroups<T> {
  overdue: T[];
  today: T[];
  /** Due within `upcomingDays` after today. */
  upcoming: T[];
  /** Due later than that. */
  later: T[];
}

export function groupByDue<T extends Dated>(
  items: readonly T[],
  today: LocalDate,
  upcomingDays = 14,
): DueGroups<T> {
  const groups: DueGroups<T> = { overdue: [], today: [], upcoming: [], later: [] };
  for (const item of sortByUrgency(items)) {
    const status = dueStatus(item.nextDueDate, today);
    if (status.kind === "overdue") groups.overdue.push(item);
    else if (status.kind === "due_today") groups.today.push(item);
    else if (status.daysUntil <= upcomingDays) groups.upcoming.push(item);
    else groups.later.push(item);
  }
  return groups;
}
