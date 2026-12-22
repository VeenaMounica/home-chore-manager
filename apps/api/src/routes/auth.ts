/**
 * Sign-in (invite-only: there is no sign-up).
 * - Email code: for anyone already in a household whose address Resend can reach.
 * - Join code: made in the app by someone signed in, either for themselves
 *   (pair a new device, 10 minutes) or for another member (invite, 7 days).
 *   Works without any email, which matters until a domain is verified.
 * Every successful sign-in issues the same kind of bearer token as before.
 */
import { todayIn } from "@homechore/core";
import { Hono, type Context } from "hono";
import { inviteEmail, signInCodeEmail } from "../auth/emails";
import { resendSender } from "../digest/send";
import type { AppEnv, AppOptions } from "../env";
import { generateEmailCode, generateJoinCode, hashEmailCode, hashJoinCode, normalizeJoinCode } from "../lib/codes";
import { ApiError, notFound } from "../lib/errors";
import { generateToken, hashToken } from "../lib/tokens";
import { emailStartBody, emailVerifyBody, inviteBody, parseBody, redeemBody } from "../lib/validation";

const MINUTE = 60_000;
const EMAIL_CODE_TTL = 10 * MINUTE;
const PAIR_TTL = 10 * MINUTE;
const INVITE_TTL = 7 * 24 * 60 * MINUTE;
const EMAIL_CODE_MAX_ATTEMPTS = 5;
/** At most this many email codes per person per 15 minutes. */
const EMAIL_CODES_PER_WINDOW = 3;

const invalidCode = () => new ApiError(400, "invalid_code", "That code is wrong or has expired.");

interface MemberRow {
  id: string;
  email: string;
  display_name: string | null;
  household_id: string;
  household_name: string;
  timezone: string;
}

const findMemberByEmail = (db: D1Database, email: string) =>
  db
    .prepare(
      `SELECT u.id, u.email, u.display_name, m.household_id, h.name AS household_name, h.timezone
         FROM users u JOIN household_members m ON m.user_id = u.id JOIN households h ON h.id = m.household_id
        WHERE u.email = ? COLLATE NOCASE LIMIT 1`,
    )
    .bind(email.trim())
    .first<MemberRow>();

async function issueToken(db: D1Database, userId: string, label: string | undefined) {
  const token = generateToken();
  await db
    .prepare("INSERT INTO api_tokens (token_hash, user_id, label) VALUES (?, ?, ?)")
    .bind(await hashToken(token), userId, label?.trim() || null)
    .run();
  return token;
}

/** Per-IP rate limit when the binding exists (production); a no-op in dev and tests. */
async function rateLimit(c: Context<AppEnv>) {
  const limiter = c.env.AUTH_LIMITER;
  if (!limiter) return;
  const ip = c.req.header("CF-Connecting-IP") ?? "unknown";
  const { success } = await limiter.limit({ key: ip });
  if (!success) throw new ApiError(429, "rate_limited", "Too many attempts. Wait a minute and try again.");
}

const senderFor = (c: Context<AppEnv>, options: AppOptions) =>
  options.sender ?? (c.env.RESEND_API_KEY ? resendSender(c.env.RESEND_API_KEY) : null);

/** Unauthenticated: request and redeem codes. */
export function publicAuthRoutes(options: AppOptions = {}) {
  const auth = new Hono<AppEnv>();
  const now = options.now ?? (() => new Date());

  /**
   * Emails a 6-digit code. Always answers the same way, so it doesn't reveal
   * whether an address belongs to a household.
   */
  auth.post("/auth/email/start", async (c) => {
    await rateLimit(c);
    const { email } = await parseBody(c, emailStartBody);
    const send = senderFor(c, options);
    if (!send) throw new ApiError(503, "email_not_configured", "Email sign-in isn't set up on this server.");
    const ok = c.json({ ok: true });

    const member = await findMemberByEmail(c.env.DB, email);
    if (!member) return ok;

    const t = now();
    const recent = await c.env.DB.prepare(
      "SELECT COUNT(*) AS n FROM sign_in_codes WHERE user_id = ? AND kind = 'email' AND created_at > ?",
    )
      .bind(member.id, new Date(t.getTime() - 15 * MINUTE).toISOString())
      .first<{ n: number }>();
    if ((recent?.n ?? 0) >= EMAIL_CODES_PER_WINDOW) return ok;

    const code = generateEmailCode();
    const id = crypto.randomUUID();
    // Only the newest email code works. Earlier ones are kept (expired) so the window count above sees them.
    await c.env.DB.batch([
      c.env.DB.prepare("UPDATE sign_in_codes SET expires_at = ? WHERE user_id = ? AND kind = 'email' AND expires_at > ?").bind(
        t.toISOString(),
        member.id,
        t.toISOString(),
      ),
      c.env.DB.prepare(
        "INSERT INTO sign_in_codes (id, kind, code_hash, user_id, expires_at, created_at) VALUES (?, 'email', ?, ?, ?, ?)",
      ).bind(id, await hashEmailCode(member.id, code), member.id, new Date(t.getTime() + EMAIL_CODE_TTL).toISOString(), t.toISOString()),
    ]);
    const email_ = signInCodeEmail(code, member.household_name, todayIn(member.timezone, t));
    const res = await send({ from: c.env.MAIL_FROM, to: member.email, ...email_, idempotencyKey: `signin:${id}` });
    if (!res.ok) console.log("sign-in email failed", res.error);
    return ok;
  });

  auth.post("/auth/email/verify", async (c) => {
    await rateLimit(c);
    const { email, code, deviceLabel } = await parseBody(c, emailVerifyBody);
    const member = await findMemberByEmail(c.env.DB, email);
    if (!member) throw invalidCode();

    const t = now().toISOString();
    const row = await c.env.DB.prepare(
      `SELECT id, code_hash, attempts FROM sign_in_codes
        WHERE user_id = ? AND kind = 'email' AND expires_at > ? ORDER BY created_at DESC LIMIT 1`,
    )
      .bind(member.id, t)
      .first<{ id: string; code_hash: string; attempts: number }>();
    if (!row) throw invalidCode();

    if (row.code_hash !== (await hashEmailCode(member.id, code))) {
      const attempts = row.attempts + 1;
      // Too many wrong guesses burns the code.
      await c.env.DB.prepare(
        attempts >= EMAIL_CODE_MAX_ATTEMPTS
          ? "UPDATE sign_in_codes SET attempts = ?, expires_at = created_at WHERE id = ?"
          : "UPDATE sign_in_codes SET attempts = ? WHERE id = ?",
      )
        .bind(attempts, row.id)
        .run();
      throw invalidCode();
    }

    await c.env.DB.prepare("UPDATE sign_in_codes SET expires_at = created_at WHERE id = ?").bind(row.id).run();
    return c.json({ token: await issueToken(c.env.DB, member.id, deviceLabel) });
  });

  /** Redeems a join code (device pairing or invite). Single use. */
  auth.post("/auth/redeem", async (c) => {
    await rateLimit(c);
    const { code, deviceLabel } = await parseBody(c, redeemBody);
    const normalized = normalizeJoinCode(code);
    if (!normalized) throw invalidCode();
    const row = await c.env.DB.prepare(
      `DELETE FROM sign_in_codes WHERE code_hash = ? AND kind IN ('pair', 'invite') AND expires_at > ?
       RETURNING user_id`,
    )
      .bind(await hashJoinCode(normalized), now().toISOString())
      .first<{ user_id: string }>();
    if (!row) throw invalidCode();
    return c.json({ token: await issueToken(c.env.DB, row.user_id, deviceLabel) });
  });

  return auth;
}

async function createJoinCode(
  db: D1Database,
  kind: "pair" | "invite",
  userId: string,
  createdBy: string,
  ttlMs: number,
  t: Date,
) {
  const code = generateJoinCode();
  const expiresAt = new Date(t.getTime() + ttlMs).toISOString();
  // One live code of each kind per person: a new one replaces the old.
  await db.batch([
    db.prepare("DELETE FROM sign_in_codes WHERE user_id = ? AND kind = ?").bind(userId, kind),
    db
      .prepare(
        "INSERT INTO sign_in_codes (id, kind, code_hash, user_id, created_by, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      )
      .bind(crypto.randomUUID(), kind, await hashJoinCode(normalizeJoinCode(code)!), userId, createdBy, expiresAt, t.toISOString()),
  ]);
  return { code, expiresAt };
}

/** Signed in: pairing codes, invites, devices, sign-out. */
export function accountRoutes(options: AppOptions = {}) {
  const account = new Hono<AppEnv>();
  const now = options.now ?? (() => new Date());

  /** A code to sign another device in as yourself. */
  account.post("/auth/pair", async (c) => {
    const { userId } = c.get("auth");
    return c.json(await createJoinCode(c.env.DB, "pair", userId, userId, PAIR_TTL, now()));
  });

  /**
   * Owner only. Invites an existing member (`userId`, e.g. to sign in their new
   * phone) or adds a new person (`email` + `displayName`). An invite signs in
   * as that person, so members can't make them; they pair their own devices instead.
   */
  account.post("/invites", async (c) => {
    const body = await parseBody(c, inviteBody);
    const auth = c.get("auth");
    const db = c.env.DB;
    if (auth.role !== "owner") throw new ApiError(403, "owner_only", "Only the household owner can invite people.");

    let invitee: { id: string; email: string; displayName: string | null };
    if ("userId" in body) {
      const m = await db
        .prepare(
          `SELECT u.id, u.email, u.display_name AS displayName FROM household_members m JOIN users u ON u.id = m.user_id
            WHERE m.household_id = ? AND u.id = ?`,
        )
        .bind(auth.householdId, body.userId)
        .first<{ id: string; email: string; displayName: string | null }>();
      if (!m) throw notFound("Member");
      invitee = m;
    } else {
      const existing = await db
        .prepare(
          `SELECT u.id, u.email, u.display_name AS displayName, m.household_id AS householdId
             FROM users u LEFT JOIN household_members m ON m.user_id = u.id
            WHERE u.email = ? COLLATE NOCASE`,
        )
        .bind(body.email)
        .first<{ id: string; email: string; displayName: string | null; householdId: string | null }>();
      if (existing?.householdId && existing.householdId !== auth.householdId) {
        throw new ApiError(409, "email_taken", "That email already belongs to another household.");
      }
      if (existing) {
        invitee = existing;
        if (!existing.householdId) {
          await db
            .prepare("INSERT INTO household_members (household_id, user_id, role) VALUES (?, ?, 'member')")
            .bind(auth.householdId, existing.id)
            .run();
        }
      } else {
        const id = crypto.randomUUID();
        await db.batch([
          db.prepare("INSERT INTO users (id, email, display_name) VALUES (?, ?, ?)").bind(id, body.email, body.displayName),
          db
            .prepare("INSERT INTO household_members (household_id, user_id, role) VALUES (?, ?, 'member')")
            .bind(auth.householdId, id),
        ]);
        invitee = { id, email: body.email, displayName: body.displayName };
      }
    }

    const t = now();
    const { code, expiresAt } = await createJoinCode(db, "invite", invitee.id, auth.userId, INVITE_TTL, t);
    const link = `${new URL(c.req.url).origin}/connect?code=${code}`;

    // Best effort: until a domain is verified, Resend only reaches the account owner.
    let emailed = false;
    const send = senderFor(c, options);
    if (send && invitee.id !== auth.userId) {
      const h = await db.prepare("SELECT name FROM households WHERE id = ?").bind(auth.householdId).first<{ name: string }>();
      const mail = inviteEmail({
        code,
        link,
        inviterName: auth.displayName ?? auth.email,
        householdName: h?.name ?? "HomeChore",
        today: c.get("today"),
      });
      const res = await send({ from: c.env.MAIL_FROM, to: invitee.email, ...mail, idempotencyKey: `invite:${invitee.id}:${expiresAt}` });
      emailed = res.ok;
    }

    return c.json({ code, expiresAt, link, emailed, member: invitee }, 201);
  });

  /** Devices signed in as you. `id` is a short, non-secret prefix of the token hash. */
  account.get("/auth/devices", async (c) => {
    const { userId, tokenHash } = c.get("auth");
    const { results } = await c.env.DB.prepare(
      `SELECT substr(token_hash, 1, 16) AS id, label, created_at AS createdAt, last_used_at AS lastUsedAt,
              token_hash = ? AS current
         FROM api_tokens WHERE user_id = ? ORDER BY COALESCE(last_used_at, created_at) DESC`,
    )
      .bind(tokenHash, userId)
      .all<{ id: string; label: string | null; createdAt: string; lastUsedAt: string | null; current: number }>();
    return c.json({ devices: results.map((d) => ({ ...d, current: d.current === 1 })) });
  });

  /** Signs out one of your devices (e.g. a lost phone). */
  account.delete("/auth/devices/:id", async (c) => {
    const { userId } = c.get("auth");
    const id = c.req.param("id");
    if (!/^[0-9a-f]{16}$/.test(id)) throw notFound("Device");
    const res = await c.env.DB.prepare("DELETE FROM api_tokens WHERE user_id = ? AND substr(token_hash, 1, 16) = ?")
      .bind(userId, id)
      .run();
    if (res.meta.changes === 0) throw notFound("Device");
    return c.body(null, 204);
  });

  /** Signs this device out (forgets its token on the server). */
  account.post("/auth/sign-out", async (c) => {
    await c.env.DB.prepare("DELETE FROM api_tokens WHERE token_hash = ?").bind(c.get("auth").tokenHash).run();
    return c.body(null, 204);
  });

  return account;
}
