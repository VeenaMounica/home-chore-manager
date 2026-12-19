/**
 * The hourly cron. For each household whose local time has reached its digest
 * hour, claim today's digest_log row (so it's sent at most once), then send one
 * email per opted-in member.
 */
import { localParts, type IntervalUnit, type LocalDate } from "@homechore/core";
import type { Bindings } from "../env";
import { renderDigest, type DigestChore, type DigestEmail } from "./render";
import { resendSender, type Sender } from "./send";

/** Sends that run late (cron outage, failed attempt) still go out within this many hours. */
export const CATCH_UP_HOURS = 4;
/** A claim stuck in "pending" this long (Worker died mid-send) may be retried. */
const STALE_PENDING_MS = 30 * 60 * 1000;

interface HouseholdRow {
  id: string;
  name: string;
  timezone: string;
  digest_hour: number;
}

export interface Recipient {
  userId: string;
  email: string;
}

export type DigestOutcome =
  | { householdId: string; result: "not_due" | "already_handled" }
  | { householdId: string; result: "skipped"; reason: string }
  | { householdId: string; result: "sent" | "failed"; sent: number; errors: string[] };

export async function loadDigest(
  db: D1Database,
  household: { id: string; name: string },
  today: LocalDate,
): Promise<DigestEmail | null> {
  const { results } = await db
    .prepare(
      `SELECT title, next_due_date, interval_unit, interval_count FROM chores
        WHERE household_id = ? AND is_active = 1 AND next_due_date <= ?`,
    )
    .bind(household.id, today)
    .all<{ title: string; next_due_date: string; interval_unit: IntervalUnit; interval_count: number }>();
  const chores: DigestChore[] = results.map((r) => ({
    title: r.title,
    nextDueDate: r.next_due_date,
    interval: { unit: r.interval_unit, count: r.interval_count },
  }));
  return renderDigest(chores, today, household.name);
}

export async function digestRecipients(db: D1Database, householdId: string): Promise<Recipient[]> {
  const { results } = await db
    .prepare(
      `SELECT u.id AS userId, u.email FROM household_members m JOIN users u ON u.id = m.user_id
        WHERE m.household_id = ? AND m.email_digest = 1 ORDER BY m.role DESC, u.email`,
    )
    .bind(householdId)
    .all<Recipient>();
  return results;
}

/** Sends `email` to each recipient separately, so one rejected address doesn't block the rest. */
export async function sendToRecipients(
  send: Sender,
  from: string,
  email: DigestEmail,
  recipients: Recipient[],
  keyPrefix: string,
): Promise<{ sent: number; ids: string[]; errors: string[] }> {
  const ids: string[] = [];
  const errors: string[] = [];
  for (const r of recipients) {
    const res = await send({ from, to: r.email, ...email, idempotencyKey: `${keyPrefix}:${r.userId}` });
    if (res.ok) ids.push(res.id);
    else errors.push(`${r.email}: ${res.error}`);
  }
  return { sent: ids.length, ids, errors };
}

async function setStatus(
  db: D1Database,
  householdId: string,
  date: LocalDate,
  status: "sent" | "skipped" | "failed",
  fields: { resendId?: string | null; error?: string | null },
) {
  await db
    .prepare(
      `UPDATE digest_log SET status = ?, resend_id = ?, error = ?, updated_at = ?
        WHERE household_id = ? AND kind = 'daily' AND local_date = ?`,
    )
    .bind(status, fields.resendId ?? null, fields.error ?? null, new Date().toISOString(), householdId, date)
    .run();
}

export async function runDailyDigests(env: Bindings, now: Date, sender?: Sender): Promise<DigestOutcome[]> {
  const send = sender ?? (env.RESEND_API_KEY ? resendSender(env.RESEND_API_KEY) : null);
  const { results: households } = await env.DB.prepare(
    "SELECT id, name, timezone, digest_hour FROM households",
  ).all<HouseholdRow>();

  const outcomes: DigestOutcome[] = [];
  for (const h of households) {
    const local = localParts(now, h.timezone);
    if (local.hour < h.digest_hour || local.hour >= h.digest_hour + CATCH_UP_HOURS) {
      outcomes.push({ householdId: h.id, result: "not_due" });
      continue;
    }

    // Claim today's row. A sent or skipped row stops repeats; failed or stale-pending rows are retried.
    const nowIso = now.toISOString();
    const claim = await env.DB.prepare(
      `INSERT INTO digest_log (household_id, kind, local_date, status, updated_at)
       VALUES (?, 'daily', ?, 'pending', ?)
       ON CONFLICT (household_id, kind, local_date) DO UPDATE
          SET status = 'pending', error = NULL, updated_at = excluded.updated_at
        WHERE digest_log.status = 'failed'
           OR (digest_log.status = 'pending' AND digest_log.updated_at < ?)`,
    )
      .bind(h.id, local.date, nowIso, new Date(now.getTime() - STALE_PENDING_MS).toISOString())
      .run();
    if (claim.meta.changes === 0) {
      outcomes.push({ householdId: h.id, result: "already_handled" });
      continue;
    }

    const email = await loadDigest(env.DB, h, local.date);
    if (!email) {
      await setStatus(env.DB, h.id, local.date, "skipped", { error: "nothing due" });
      outcomes.push({ householdId: h.id, result: "skipped", reason: "nothing due" });
      continue;
    }
    const recipients = await digestRecipients(env.DB, h.id);
    if (recipients.length === 0) {
      await setStatus(env.DB, h.id, local.date, "skipped", { error: "no recipients" });
      outcomes.push({ householdId: h.id, result: "skipped", reason: "no recipients" });
      continue;
    }
    if (!send) {
      await setStatus(env.DB, h.id, local.date, "failed", { error: "RESEND_API_KEY is not set" });
      outcomes.push({ householdId: h.id, result: "failed", sent: 0, errors: ["RESEND_API_KEY is not set"] });
      continue;
    }

    const result = await sendToRecipients(send, env.MAIL_FROM, email, recipients, `${h.id}:daily:${local.date}`);
    // Partly delivered counts as sent: retrying would re-email the people who already got it.
    const status = result.sent > 0 ? "sent" : "failed";
    await setStatus(env.DB, h.id, local.date, status, {
      resendId: result.ids.join(",") || null,
      error: result.errors.join("; ") || null,
    });
    outcomes.push({ householdId: h.id, result: status, sent: result.sent, errors: result.errors });
  }
  return outcomes;
}
