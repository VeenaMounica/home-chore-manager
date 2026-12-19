import type { Chore, Completion, DueStatus, Interval, LocalDate } from "@homechore/core";

export type ChoreDto = Chore & { status: DueStatus };
export type CompletionDto = Completion & { completedByName: string | null };

export interface Member {
  id: string;
  email: string;
  displayName: string | null;
  role: "owner" | "member";
  emailDigest: boolean;
  /** Phones registered for the morning push. */
  pushDevices: number;
}

export interface Household {
  id: string;
  name: string;
  timezone: string;
  digestHour: number;
  /** 0 = Sunday … 6 = Saturday; null = weekly recap off. */
  weeklyDigestDow: number | null;
  members: Member[];
}

export interface MeResponse {
  user: { id: string; email: string; displayName: string | null; role: "owner" | "member"; emailDigest: boolean };
  household: Household;
  today: LocalDate;
}

export interface ChoresResponse {
  today: LocalDate;
  chores: ChoreDto[];
}

export interface CompleteResponse {
  chore: ChoreDto;
  completion: CompletionDto | null;
  alreadyCompleted: boolean;
}

export interface ChoreInput {
  title: string;
  category: Chore["category"];
  notes: string | null;
  interval: Chore["interval"];
}

export interface RhythmSuggestion {
  choreId: string;
  title: string;
  interval: Interval;
  suggested: Interval;
  typicalDays: number;
}

export interface StatsResponse {
  today: LocalDate;
  days: number;
  since: LocalDate;
  handled: number;
  onTime: number;
  byMember: { userId: string; displayName: string | null; count: number }[];
  active: number;
  overdue: number;
  suggestions: RhythmSuggestion[];
}
