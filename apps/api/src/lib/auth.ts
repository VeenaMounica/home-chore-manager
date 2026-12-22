import { todayIn } from "@homechore/core";
import { createMiddleware } from "hono/factory";
import type { AppEnv, AppOptions, AuthContext } from "../env";
import { ApiError } from "./errors";
import { hashToken, looksLikeToken } from "./tokens";

const LAST_USED_RESOLUTION_MS = 60 * 60 * 1000;

interface TokenLookupRow {
  user_id: string;
  email: string;
  display_name: string | null;
  household_id: string;
  role: "owner" | "member";
  timezone: string;
  last_used_at: string | null;
}

const unauthorized = () => new ApiError(401, "unauthorized", "Missing or invalid API token");

/**
 * Resolves `Authorization: Bearer <token>` to a user and household, and works
 * out today's date in that household's timezone.
 */
export function requireAuth(options: AppOptions) {
  const now = options.now ?? (() => new Date());

  return createMiddleware<AppEnv>(async (c, next) => {
    const header = c.req.header("Authorization") ?? "";
    const [scheme, token] = header.split(" ");
    if (scheme !== "Bearer" || !token || !looksLikeToken(token)) throw unauthorized();

    const tokenHash = await hashToken(token);
    // Phase 1: one household per user. Later a household switcher picks one explicitly.
    const row = await c.env.DB.prepare(
      `SELECT u.id AS user_id, u.email, u.display_name, m.household_id, m.role, h.timezone, t.last_used_at
         FROM api_tokens t
         JOIN users u ON u.id = t.user_id
         JOIN household_members m ON m.user_id = u.id
         JOIN households h ON h.id = m.household_id
        WHERE t.token_hash = ?
        ORDER BY m.household_id
        LIMIT 1`,
    )
      .bind(tokenHash)
      .first<TokenLookupRow>();
    if (!row) throw unauthorized();

    const instant = now();
    // Write "last used" at most once an hour, not on every request.
    if (!row.last_used_at || instant.getTime() - Date.parse(row.last_used_at) > LAST_USED_RESOLUTION_MS) {
      await c.env.DB.prepare("UPDATE api_tokens SET last_used_at = ? WHERE token_hash = ?")
        .bind(instant.toISOString(), tokenHash)
        .run();
    }

    const auth: AuthContext = {
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      householdId: row.household_id,
      role: row.role,
      timezone: row.timezone,
      tokenHash,
    };
    c.set("auth", auth);
    c.set("today", todayIn(row.timezone, instant));
    await next();
  });
}
