/** D1 row types, mappers to the shared domain types, and the queries the routes share. */
import {
  dueStatus,
  type Chore,
  type ChoreCategory,
  type Completion,
  type DueStatus,
  type IntervalUnit,
  type LocalDate,
  type ScheduleState,
} from "@homechore/core";
import { conflict, notFound } from "./errors";

export interface ChoreRow {
  id: string;
  household_id: string;
  title: string;
  category: string | null;
  notes: string | null;
  interval_unit: IntervalUnit;
  interval_count: number;
  next_due_date: string;
  last_completed_on: string | null;
  is_active: number;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface CompletionRow {
  id: string;
  chore_id: string;
  household_id: string;
  completed_on: string;
  due_date: string;
  completed_by: string | null;
  completed_by_name?: string | null;
  note: string | null;
  created_at: string;
}

export type ChoreDto = Chore & { status: DueStatus };
export type CompletionDto = Completion & { completedByName: string | null };

export function toChore(row: ChoreRow, today: LocalDate): ChoreDto {
  return {
    id: row.id,
    householdId: row.household_id,
    title: row.title,
    category: row.category as ChoreCategory | null,
    notes: row.notes,
    interval: { unit: row.interval_unit, count: row.interval_count },
    nextDueDate: row.next_due_date,
    lastCompletedOn: row.last_completed_on,
    isActive: row.is_active === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    status: dueStatus(row.next_due_date, today),
  };
}

export function toCompletion(row: CompletionRow): CompletionDto {
  return {
    id: row.id,
    choreId: row.chore_id,
    completedOn: row.completed_on,
    dueDate: row.due_date,
    completedBy: row.completed_by,
    completedByName: row.completed_by_name ?? null,
    note: row.note,
    createdAt: row.created_at,
  };
}

export const scheduleOf = (row: ChoreRow): ScheduleState => ({
  nextDueDate: row.next_due_date,
  lastCompletedOn: row.last_completed_on,
});

export const nowIso = () => new Date().toISOString();

export async function getChoreRow(db: D1Database, householdId: string, id: string): Promise<ChoreRow> {
  const row = await db
    .prepare("SELECT * FROM chores WHERE id = ? AND household_id = ?")
    .bind(id, householdId)
    .first<ChoreRow>();
  if (!row) throw notFound("Chore");
  return row;
}

/**
 * The schedule update that goes with a completion or undo. It only applies if
 * nobody else has changed the chore since we read it (`version` check).
 */
export function updateScheduleStmt(db: D1Database, row: ChoreRow, next: ScheduleState): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE chores
          SET next_due_date = ?, last_completed_on = ?, version = version + 1, updated_at = ?
        WHERE id = ? AND version = ?`,
    )
    .bind(next.nextDueDate, next.lastCompletedOn, nowIso(), row.id, row.version);
}

/** Throws 409 if the guarded UPDATE in a batch didn't match (the chore changed underneath us). */
export function assertApplied(result: D1Result | undefined): void {
  if (!result || result.meta.changes === 0) throw conflict();
}
