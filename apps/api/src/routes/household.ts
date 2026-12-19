import { Hono } from "hono";
import type { AppEnv } from "../env";
import { notFound } from "../lib/errors";
import { parseBody, registerPushBody, unregisterPushBody, updateHouseholdBody, updateMeBody } from "../lib/validation";

interface HouseholdRow {
  id: string;
  name: string;
  timezone: string;
  digest_hour: number;
  weekly_digest_dow: number | null;
}

export const household = new Hono<AppEnv>();

async function loadHousehold(db: D1Database, id: string) {
  const h = await db
    .prepare("SELECT id, name, timezone, digest_hour, weekly_digest_dow FROM households WHERE id = ?")
    .bind(id)
    .first<HouseholdRow>();
  if (!h) throw notFound("Household");
  const { results: members } = await db
    .prepare(
      `SELECT u.id, u.email, u.display_name AS displayName, m.role, m.email_digest AS emailDigest,
              (SELECT COUNT(*) FROM push_tokens p WHERE p.user_id = u.id) AS pushDevices
         FROM household_members m JOIN users u ON u.id = m.user_id
        WHERE m.household_id = ?
        ORDER BY m.role DESC, u.email`,
    )
    .bind(id)
    .all<{ id: string; email: string; displayName: string | null; role: string; emailDigest: number; pushDevices: number }>();
  return {
    id: h.id,
    name: h.name,
    timezone: h.timezone,
    digestHour: h.digest_hour,
    weeklyDigestDow: h.weekly_digest_dow,
    members: members.map((m) => ({ ...m, emailDigest: m.emailDigest === 1 })),
  };
}

async function meResponse(db: D1Database, auth: AppEnv["Variables"]["auth"], today: string) {
  const h = await loadHousehold(db, auth.householdId);
  const self = h.members.find((m) => m.id === auth.userId);
  return {
    user: {
      id: auth.userId,
      email: auth.email,
      displayName: self?.displayName ?? auth.displayName,
      role: auth.role,
      emailDigest: self?.emailDigest ?? true,
    },
    household: h,
    today,
  };
}

household.get("/me", async (c) => c.json(await meResponse(c.env.DB, c.get("auth"), c.get("today"))));

/** The caller's own settings: display name and whether they get the digest emails. */
household.patch("/me", async (c) => {
  const body = await parseBody(c, updateMeBody);
  const auth = c.get("auth");
  const stmts: D1PreparedStatement[] = [];
  if (body.displayName !== undefined) {
    stmts.push(c.env.DB.prepare("UPDATE users SET display_name = ? WHERE id = ?").bind(body.displayName, auth.userId));
  }
  if (body.emailDigest !== undefined) {
    stmts.push(
      c.env.DB.prepare("UPDATE household_members SET email_digest = ? WHERE household_id = ? AND user_id = ?").bind(
        body.emailDigest ? 1 : 0,
        auth.householdId,
        auth.userId,
      ),
    );
  }
  await c.env.DB.batch(stmts);
  return c.json(await meResponse(c.env.DB, auth, c.get("today")));
});

household.patch("/household", async (c) => {
  const body = await parseBody(c, updateHouseholdBody);
  const { householdId } = c.get("auth");
  const current = await loadHousehold(c.env.DB, householdId);
  await c.env.DB.prepare(
    "UPDATE households SET name = ?, timezone = ?, digest_hour = ?, weekly_digest_dow = ? WHERE id = ?",
  )
    .bind(
      body.name ?? current.name,
      body.timezone ?? current.timezone,
      body.digestHour ?? current.digestHour,
      body.weeklyDigestDow === undefined ? current.weeklyDigestDow : body.weeklyDigestDow,
      householdId,
    )
    .run();
  return c.json({ household: await loadHousehold(c.env.DB, householdId) });
});

/** Registers this phone for the morning push. Re-registering moves the token to the caller. */
household.post("/push-tokens", async (c) => {
  const { token, platform } = await parseBody(c, registerPushBody);
  await c.env.DB.prepare(
    `INSERT INTO push_tokens (token, user_id, platform) VALUES (?, ?, ?)
     ON CONFLICT (token) DO UPDATE SET user_id = excluded.user_id, platform = excluded.platform`,
  )
    .bind(token, c.get("auth").userId, platform)
    .run();
  return c.body(null, 204);
});

/** Stops pushes to this phone. Only the caller's own tokens can be removed. */
household.delete("/push-tokens", async (c) => {
  const { token } = await parseBody(c, unregisterPushBody);
  await c.env.DB.prepare("DELETE FROM push_tokens WHERE token = ? AND user_id = ?").bind(token, c.get("auth").userId).run();
  return c.body(null, 204);
});
