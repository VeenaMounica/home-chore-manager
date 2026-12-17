import {
  applyCompletion,
  initialSchedule,
  postpone,
  rescheduleForInterval,
  skipCycle,
  sortByUrgency,
  undoCompletion,
  type InitialScheduleOptions,
  type ScheduleState,
} from "@homechore/core";
import { Hono } from "hono";
import type { AppEnv } from "../env";
import {
  assertApplied,
  getChoreRow,
  nowIso,
  scheduleOf,
  toChore,
  toCompletion,
  updateScheduleStmt,
  type ChoreRow,
  type CompletionRow,
} from "../lib/db";
import { ApiError, notFound } from "../lib/errors";
import { completeBody, createChoreBody, parseBody, postponeBody, updateChoreBody } from "../lib/validation";

export const chores = new Hono<AppEnv>();

/** All chores for the household, most urgent first. `?include=inactive` adds paused chores. */
chores.get("/chores", async (c) => {
  const { householdId } = c.get("auth");
  const today = c.get("today");
  const includeInactive = c.req.query("include") === "inactive";
  const { results } = await c.env.DB.prepare(
    `SELECT * FROM chores WHERE household_id = ? ${includeInactive ? "" : "AND is_active = 1"}`,
  )
    .bind(householdId)
    .all<ChoreRow>();
  const list = sortByUrgency(results.map((r) => toChore(r, today)));
  return c.json({ today, chores: list });
});

chores.get("/chores/:id", async (c) => {
  const row = await getChoreRow(c.env.DB, c.get("auth").householdId, c.req.param("id"));
  return c.json({ chore: toChore(row, c.get("today")) });
});

chores.post("/chores", async (c) => {
  const body = await parseBody(c, createChoreBody);
  const { householdId, userId } = c.get("auth");
  const today = c.get("today");

  if (body.lastDoneOn !== undefined && body.firstDueOn !== undefined) {
    throw new ApiError(400, "invalid_request", "Give either lastDoneOn or firstDueOn, not both");
  }
  const opts: InitialScheduleOptions =
    body.lastDoneOn !== undefined
      ? { today, lastDoneOn: body.lastDoneOn }
      : body.firstDueOn !== undefined
        ? { today, firstDueOn: body.firstDueOn }
        : { today };
  const schedule = initialSchedule(body.interval, opts);

  const id = crypto.randomUUID();
  const ts = nowIso();
  const statements = [
    c.env.DB.prepare(
      `INSERT INTO chores (id, household_id, title, category, notes, interval_unit, interval_count,
                           next_due_date, last_completed_on, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    ).bind(
      id,
      householdId,
      body.title,
      body.category ?? null,
      body.notes ?? null,
      body.interval.unit,
      body.interval.count,
      schedule.nextDueDate,
      schedule.lastCompletedOn,
      ts,
      ts,
    ),
  ];
  // "Last done on" is real history, so record it as a completion too.
  if (body.lastDoneOn !== undefined) {
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO completions (id, chore_id, household_id, completed_on, due_date, completed_by, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
      ).bind(crypto.randomUUID(), id, householdId, body.lastDoneOn, body.lastDoneOn, userId, ts),
    );
  }
  await c.env.DB.batch(statements);

  const row = await getChoreRow(c.env.DB, householdId, id);
  return c.json({ chore: toChore(row, today) }, 201);
});

chores.patch("/chores/:id", async (c) => {
  const body = await parseBody(c, updateChoreBody);
  const { householdId } = c.get("auth");
  const row = await getChoreRow(c.env.DB, householdId, c.req.param("id"));

  let schedule: ScheduleState = scheduleOf(row);
  if (body.interval) schedule = rescheduleForInterval(schedule, body.interval);
  if (body.nextDueDate !== undefined) schedule = { ...schedule, nextDueDate: body.nextDueDate };

  const result = await c.env.DB.prepare(
    `UPDATE chores
        SET title = ?, category = ?, notes = ?, interval_unit = ?, interval_count = ?,
            is_active = ?, next_due_date = ?, version = version + 1, updated_at = ?
      WHERE id = ? AND version = ?`,
  )
    .bind(
      body.title ?? row.title,
      body.category !== undefined ? body.category : row.category,
      body.notes !== undefined ? body.notes : row.notes,
      body.interval?.unit ?? row.interval_unit,
      body.interval?.count ?? row.interval_count,
      body.isActive !== undefined ? Number(body.isActive) : row.is_active,
      schedule.nextDueDate,
      nowIso(),
      row.id,
      row.version,
    )
    .run();
  assertApplied(result);

  const updated = await getChoreRow(c.env.DB, householdId, row.id);
  return c.json({ chore: toChore(updated, c.get("today")) });
});

chores.delete("/chores/:id", async (c) => {
  const { householdId } = c.get("auth");
  const result = await c.env.DB.prepare("DELETE FROM chores WHERE id = ? AND household_id = ?")
    .bind(c.req.param("id"), householdId)
    .run();
  if (result.meta.changes === 0) throw notFound("Chore");
  return c.body(null, 204);
});

/** Mark done (today by default, or a past date). Returns the completion id so the app can offer Undo. */
chores.post("/chores/:id/complete", async (c) => {
  const body = await parseBody(c, completeBody);
  const { householdId, userId } = c.get("auth");
  const today = c.get("today");
  const row = await getChoreRow(c.env.DB, householdId, c.req.param("id"));
  const completedOn = body.completedOn ?? today;

  // Both phones tapping "done" on the same day shouldn't log it twice.
  if (row.last_completed_on === completedOn) {
    const existing = await c.env.DB.prepare(
      `SELECT * FROM completions WHERE chore_id = ? AND completed_on = ? ORDER BY created_at DESC LIMIT 1`,
    )
      .bind(row.id, completedOn)
      .first<CompletionRow>();
    return c.json({
      chore: toChore(row, today),
      completion: existing ? toCompletion(existing) : null,
      alreadyCompleted: true,
    });
  }

  const next = applyCompletion(scheduleOf(row), { unit: row.interval_unit, count: row.interval_count }, completedOn, today);
  const completionId = crypto.randomUUID();
  const [insert, update] = await c.env.DB.batch([
    // Guarded by the same version check as the update, so a conflicting write leaves no orphan row.
    c.env.DB.prepare(
      `INSERT INTO completions (id, chore_id, household_id, completed_on, due_date, completed_by, note, created_at)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?
        WHERE EXISTS (SELECT 1 FROM chores WHERE id = ? AND version = ?)`,
    ).bind(
      completionId,
      row.id,
      householdId,
      completedOn,
      row.next_due_date,
      userId,
      body.note ?? null,
      nowIso(),
      row.id,
      row.version,
    ),
    updateScheduleStmt(c.env.DB, row, next),
  ]);
  assertApplied(insert);
  assertApplied(update);

  const [updated, completion] = await Promise.all([
    getChoreRow(c.env.DB, householdId, row.id),
    c.env.DB.prepare("SELECT * FROM completions WHERE id = ?").bind(completionId).first<CompletionRow>(),
  ]);
  return c.json({
    chore: toChore(updated, today),
    completion: completion ? toCompletion(completion) : null,
    alreadyCompleted: false,
  });
});

chores.post("/chores/:id/skip", async (c) => {
  const { householdId } = c.get("auth");
  const today = c.get("today");
  const row = await getChoreRow(c.env.DB, householdId, c.req.param("id"));
  const next = skipCycle(scheduleOf(row), { unit: row.interval_unit, count: row.interval_count }, today);
  assertApplied(await updateScheduleStmt(c.env.DB, row, next).run());
  return c.json({ chore: toChore(await getChoreRow(c.env.DB, householdId, row.id), today) });
});

chores.post("/chores/:id/postpone", async (c) => {
  const { days } = await parseBody(c, postponeBody);
  const { householdId } = c.get("auth");
  const today = c.get("today");
  const row = await getChoreRow(c.env.DB, householdId, c.req.param("id"));
  const next = postpone(scheduleOf(row), days, today);
  assertApplied(await updateScheduleStmt(c.env.DB, row, next).run());
  return c.json({ chore: toChore(await getChoreRow(c.env.DB, householdId, row.id), today) });
});

chores.get("/chores/:id/completions", async (c) => {
  const { householdId } = c.get("auth");
  const row = await getChoreRow(c.env.DB, householdId, c.req.param("id"));
  const limit = Math.min(Math.max(Number(c.req.query("limit")) || 30, 1), 200);
  const { results } = await c.env.DB.prepare(
    `SELECT c.*, COALESCE(u.display_name, u.email) AS completed_by_name
       FROM completions c LEFT JOIN users u ON u.id = c.completed_by
      WHERE c.chore_id = ?
      ORDER BY c.completed_on DESC, c.created_at DESC
      LIMIT ?`,
  )
    .bind(row.id, limit)
    .all<CompletionRow>();
  return c.json({ completions: results.map(toCompletion) });
});

/** Undo a completion. Restores the exact due date from before it if it was the latest one. */
chores.delete("/completions/:id", async (c) => {
  const { householdId } = c.get("auth");
  const today = c.get("today");
  const completion = await c.env.DB.prepare("SELECT * FROM completions WHERE id = ? AND household_id = ?")
    .bind(c.req.param("id"), householdId)
    .first<CompletionRow>();
  if (!completion) throw notFound("Completion");

  const row = await getChoreRow(c.env.DB, householdId, completion.chore_id);
  const remaining = await c.env.DB.prepare(
    "SELECT MAX(completed_on) AS latest FROM completions WHERE chore_id = ? AND id <> ?",
  )
    .bind(row.id, completion.id)
    .first<{ latest: string | null }>();

  const next = undoCompletion(
    scheduleOf(row),
    { completedOn: completion.completed_on, dueDate: completion.due_date },
    remaining?.latest ?? null,
  );
  const [del, update] = await c.env.DB.batch([
    c.env.DB.prepare(
      "DELETE FROM completions WHERE id = ? AND EXISTS (SELECT 1 FROM chores WHERE id = ? AND version = ?)",
    ).bind(completion.id, row.id, row.version),
    updateScheduleStmt(c.env.DB, row, next),
  ]);
  assertApplied(del);
  assertApplied(update);

  return c.json({ chore: toChore(await getChoreRow(c.env.DB, householdId, row.id), today) });
});
