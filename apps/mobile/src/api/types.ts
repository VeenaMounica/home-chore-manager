import type { Chore, Completion, DueStatus, LocalDate } from "@homechore/core";

export type ChoreDto = Chore & { status: DueStatus };
export type CompletionDto = Completion & { completedByName: string | null };

export interface Member {
  id: string;
  email: string;
  displayName: string | null;
  role: "owner" | "member";
  emailDigest: boolean;
}

export interface Household {
  id: string;
  name: string;
  timezone: string;
  digestHour: number;
  members: Member[];
}

export interface MeResponse {
  user: { id: string; email: string; displayName: string | null; role: "owner" | "member" };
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
