import { Hono } from "hono";
import type { AppEnv } from "../env";
import { notFound } from "../lib/errors";
import { parseBody, updateHouseholdBody } from "../lib/validation";

interface HouseholdRow {
  id: string;
  name: string;
  timezone: string;
  digest_hour: number;
}

export const household = new Hono<AppEnv>();

async function loadHousehold(db: D1Database, id: string) {
  const h = await db
    .prepare("SELECT id, name, timezone, digest_hour FROM households WHERE id = ?")
    .bind(id)
    .first<HouseholdRow>();
  if (!h) throw notFound("Household");
  const { results: members } = await db
    .prepare(
      `SELECT u.id, u.email, u.display_name AS displayName, m.role, m.email_digest AS emailDigest
         FROM household_members m JOIN users u ON u.id = m.user_id
        WHERE m.household_id = ?
        ORDER BY m.role DESC, u.email`,
    )
    .bind(id)
    .all<{ id: string; email: string; displayName: string | null; role: string; emailDigest: number }>();
  return {
    id: h.id,
    name: h.name,
    timezone: h.timezone,
    digestHour: h.digest_hour,
    members: members.map((m) => ({ ...m, emailDigest: m.emailDigest === 1 })),
  };
}

household.get("/me", async (c) => {
  const auth = c.get("auth");
  return c.json({
    user: { id: auth.userId, email: auth.email, displayName: auth.displayName, role: auth.role },
    household: await loadHousehold(c.env.DB, auth.householdId),
    today: c.get("today"),
  });
});

household.patch("/household", async (c) => {
  const body = await parseBody(c, updateHouseholdBody);
  const { householdId } = c.get("auth");
  const current = await loadHousehold(c.env.DB, householdId);
  await c.env.DB.prepare("UPDATE households SET name = ?, timezone = ?, digest_hour = ? WHERE id = ?")
    .bind(body.name ?? current.name, body.timezone ?? current.timezone, body.digestHour ?? current.digestHour, householdId)
    .run();
  return c.json({ household: await loadHousehold(c.env.DB, householdId) });
});
