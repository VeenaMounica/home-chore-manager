/**
 * The hourly cron. For each household whose local time is in its digest window,
 * runs three independent jobs, each claimed in digest_log so it happens at most
 * once per day: the morning email, the morning push, and (on the chosen
 * weekday) the weekly recap email.
 */
import { addDays, dayOfWeek, localParts, type IntervalUnit, type LocalDate } from "@homechore/core";
import type { Bindings } from "../env";
import { computeStats } from "../stats";
import { expoPusher, type PushMessage, type Pusher } from "./push";
import { renderDigest, renderPush, type DigestChore, type DigestEmail } from "./render";
import { resendSender, type Sender } from "./send";
import { renderWeekly } from "./weekly";

/** Sends that run late (cron outage, failed attempt) still go out within this many hours. */
export const CATCH_UP_HOURS = 4;
/** A claim stuck in "pending" this long (Worker died mid-send) may be retried. */
const STALE_PENDING_MS = 30 * 60 * 1000;

export type DigestKind = "daily" | "push" | "weekly";

interface HouseholdRow {
  id: string;
  name: string;
  timezone: string;
  digest_hour: number;
  weekly_digest_dow: number | null;
}

export interface Recipient {
  userId: string;
  email: string;
}

export type DigestOutcome = { householdId: string; kind: DigestKind } & (
  | { result: "not_due" | "already_handled" }
  | { result: "skipped"; reason: string }
  | { result: "sent" | "failed"; sent: number; errors: string[] }
);

type JobResult =
  | { result: "skipped"; reason: string }
  | { result: "sent" | "failed"; sent: number; errors: string[]; ids: string[] };

export interface DigestDeps {
  /** Email sender; defaults to Resend when RESEND_API_KEY is set. */
  sender?: Sender;
  /** Push sender; defaults to Expo's push service. */
  pusher?: Pusher;
}

// ── Loading ────────────────────────────────────────────────────────────────

type DueRow = { title: string; next_due_date: string; interval_unit: IntervalUnit; interval_count: number };
const toDigestChore = (r: DueRow): DigestChore => ({
  title: r.title,
  nextDueDate: r.next_due_date,
  interval: { unit: r.interval_unit, count: r.interval_count },
});

/** Active chores due on or before `until`, soonest first. */
export async function loadDueChores(db: D1Database, householdId: string, until: LocalDate): Promise<DigestChore[]> {
  const { results } = await db
    .prepare(
      `SELECT title, next_due_date, interval_unit, interval_count FROM chores
        WHERE household_id = ? AND is_active = 1 AND next_due_date <= ?
        ORDER BY next_due_date, title`,
    )
    .bind(householdId, until)
    .all<DueRow>();
  return results.map(toDigestChore);
}

export async function loadDigest(
  db: D1Database,
  household: { id: string; name: string },
  today: LocalDate,
): Promise<DigestEmail | null> {
  return renderDigest(await loadDueChores(db, household.id, today), today, household.name);
}

export async function loadWeekly(
  db: D1Database,
  household: { id: string; name: string },
  today: LocalDate,
): Promise<DigestEmail | null> {
  const [stats, ahead, done] = await Promise.all([
    computeStats(db, household.id, today, 7),
    loadDueChores(db, household.id, addDays(today, 7)),
    db
      .prepare(
        `SELECT ch.title, COUNT(*) AS times FROM completions c JOIN chores ch ON ch.id = c.chore_id
          WHERE c.household_id = ? AND c.completed_on BETWEEN ? AND ?
          GROUP BY c.chore_id ORDER BY times DESC, ch.title`,
      )
      .bind(household.id, addDays(today, -6), today)
      .all<{ title: string; times: number }>(),
  ]);
  return renderWeekly({
    householdName: household.name,
    today,
    handled: stats.handled,
    onTime: stats.onTime,
    byMember: stats.byMember,
    done: done.results,
    ahead,
    suggestions: stats.suggestions,
  });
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

/** Push tokens of every member, optionally just one user's. */
export async function pushTargets(db: D1Database, householdId: string, userId?: string): Promise<string[]> {
  const { results } = await db
    .prepare(
      `SELECT p.token FROM push_tokens p JOIN household_members m ON m.user_id = p.user_id
        WHERE m.household_id = ? ${userId ? "AND p.user_id = ?" : ""} ORDER BY p.created_at`,
    )
    .bind(...(userId ? [householdId, userId] : [householdId]))
    .all<{ token: string }>();
  return results.map((r) => r.token);
}

// ── Sending ────────────────────────────────────────────────────────────────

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

/** Pushes to each token; forgets tokens Expo says are no longer registered. */
export async function sendPushes(
  db: D1Database,
  push: Pusher,
  tokens: string[],
  content: Omit<PushMessage, "to">,
  now: Date,
): Promise<{ sent: number; ids: string[]; errors: string[] }> {
  const tickets = await push(tokens.map((to) => ({ to, ...content })));
  const ids: string[] = [];
  const errors: string[] = [];
  const stmts: D1PreparedStatement[] = [];
  tickets.forEach((t, i) => {
    const token = tokens[i]!;
    if (t.ok) {
      ids.push(t.id);
      stmts.push(db.prepare("UPDATE push_tokens SET last_sent_at = ? WHERE token = ?").bind(now.toISOString(), token));
    } else {
      errors.push(`${token.slice(0, 22)}…: ${t.error}`);
      if (t.unregistered) stmts.push(db.prepare("DELETE FROM push_tokens WHERE token = ?").bind(token));
    }
  });
  if (stmts.length) await db.batch(stmts);
  return { sent: ids.length, ids, errors };
}

// ── The cron ───────────────────────────────────────────────────────────────

/** Claims today's row for `kind`. Sent/skipped rows stop repeats; failed or stale-pending rows are retried. */
async function claim(db: D1Database, householdId: string, kind: DigestKind, date: LocalDate, now: Date) {
  const res = await db
    .prepare(
      `INSERT INTO digest_log (household_id, kind, local_date, status, updated_at)
       VALUES (?, ?, ?, 'pending', ?)
       ON CONFLICT (household_id, kind, local_date) DO UPDATE
          SET status = 'pending', error = NULL, updated_at = excluded.updated_at
        WHERE digest_log.status = 'failed'
           OR (digest_log.status = 'pending' AND digest_log.updated_at < ?)`,
    )
    .bind(householdId, kind, date, now.toISOString(), new Date(now.getTime() - STALE_PENDING_MS).toISOString())
    .run();
  return res.meta.changes > 0;
}

async function finish(db: D1Database, householdId: string, kind: DigestKind, date: LocalDate, now: Date, r: JobResult) {
  const isSkip = r.result === "skipped";
  await db
    .prepare(
      `UPDATE digest_log SET status = ?, resend_id = ?, error = ?, updated_at = ?
        WHERE household_id = ? AND kind = ? AND local_date = ?`,
    )
    .bind(
      r.result,
      isSkip ? null : r.ids.join(",") || null,
      isSkip ? r.reason : r.errors.join("; ") || null,
      now.toISOString(),
      householdId,
      kind,
      date,
    )
    .run();
}

/** Partly delivered counts as sent: retrying would repeat it for the people who already got it. */
const outcomeOf = (r: { sent: number; ids: string[]; errors: string[] }): JobResult => ({
  result: r.sent > 0 ? "sent" : "failed",
  ...r,
});

async function emailJob(
  env: Bindings,
  send: Sender | null,
  h: HouseholdRow,
  kind: "daily" | "weekly",
  date: LocalDate,
): Promise<JobResult> {
  const email = kind === "daily" ? await loadDigest(env.DB, h, date) : await loadWeekly(env.DB, h, date);
  if (!email) return { result: "skipped", reason: kind === "daily" ? "nothing due" : "quiet week" };
  const recipients = await digestRecipients(env.DB, h.id);
  if (recipients.length === 0) return { result: "skipped", reason: "no recipients" };
  if (!send) return { result: "failed", sent: 0, ids: [], errors: ["RESEND_API_KEY is not set"] };
  return outcomeOf(await sendToRecipients(send, env.MAIL_FROM, email, recipients, `${h.id}:${kind}:${date}`));
}

async function pushJob(env: Bindings, push: Pusher, h: HouseholdRow, date: LocalDate, now: Date): Promise<JobResult> {
  const content = renderPush(await loadDueChores(env.DB, h.id, date), date);
  if (!content) return { result: "skipped", reason: "nothing due" };
  const tokens = await pushTargets(env.DB, h.id);
  if (tokens.length === 0) return { result: "skipped", reason: "no devices" };
  return outcomeOf(await sendPushes(env.DB, push, tokens, { ...content, data: { url: "/" } }, now));
}

export async function runDigests(env: Bindings, now: Date, deps: DigestDeps = {}): Promise<DigestOutcome[]> {
  const send = deps.sender ?? (env.RESEND_API_KEY ? resendSender(env.RESEND_API_KEY) : null);
  const push = deps.pusher ?? expoPusher();
  const { results: households } = await env.DB.prepare(
    "SELECT id, name, timezone, digest_hour, weekly_digest_dow FROM households",
  ).all<HouseholdRow>();

  const outcomes: DigestOutcome[] = [];
  for (const h of households) {
    const local = localParts(now, h.timezone);
    const inWindow = local.hour >= h.digest_hour && local.hour < h.digest_hour + CATCH_UP_HOURS;
    const jobs: [DigestKind, boolean, () => Promise<JobResult>][] = [
      ["daily", inWindow, () => emailJob(env, send, h, "daily", local.date)],
      ["push", inWindow, () => pushJob(env, push, h, local.date, now)],
      [
        "weekly",
        inWindow && h.weekly_digest_dow !== null && dayOfWeek(local.date) === h.weekly_digest_dow,
        () => emailJob(env, send, h, "weekly", local.date),
      ],
    ];

    for (const [kind, due, job] of jobs) {
      if (!due) {
        outcomes.push({ householdId: h.id, kind, result: "not_due" });
        continue;
      }
      if (!(await claim(env.DB, h.id, kind, local.date, now))) {
        outcomes.push({ householdId: h.id, kind, result: "already_handled" });
        continue;
      }
      let r: JobResult;
      try {
        r = await job();
      } catch (err) {
        // Record it so the next hour retries instead of leaving the claim pending.
        r = { result: "failed", sent: 0, ids: [], errors: [err instanceof Error ? err.message : String(err)] };
      }
      await finish(env.DB, h.id, kind, local.date, now, r);
      outcomes.push(
        r.result === "skipped"
          ? { householdId: h.id, kind, result: "skipped", reason: r.reason }
          : { householdId: h.id, kind, result: r.result, sent: r.sent, errors: r.errors },
      );
    }
  }
  return outcomes;
}
