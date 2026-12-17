/** Domain types shared by the API (D1 rows mapped to camelCase) and the app. */
import type { LocalDate } from "./date";
import type { Interval } from "./recurrence";

export const CHORE_CATEGORIES = [
  "bedding",
  "towels",
  "kitchen",
  "furniture",
  "appliance",
  "personal_care",
  "cleaning",
  "other",
] as const;

export type ChoreCategory = (typeof CHORE_CATEGORIES)[number];

export interface Chore {
  id: string;
  householdId: string;
  title: string;
  category: ChoreCategory | null;
  notes: string | null;
  interval: Interval;
  nextDueDate: LocalDate;
  lastCompletedOn: LocalDate | null;
  isActive: boolean;
  /** ISO UTC timestamp */
  createdAt: string;
  /** ISO UTC timestamp */
  updatedAt: string;
}

export interface Completion {
  id: string;
  choreId: string;
  completedOn: LocalDate;
  /** The chore's nextDueDate just before this completion, so undo is exact. */
  dueDate: LocalDate;
  completedBy: string | null;
  note: string | null;
  /** ISO UTC timestamp */
  createdAt: string;
}
