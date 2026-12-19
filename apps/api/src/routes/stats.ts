import { Hono } from "hono";
import type { AppEnv } from "../env";
import { ApiError } from "../lib/errors";
import { computeStats } from "../stats";

export const stats = new Hono<AppEnv>();

const WINDOWS = [7, 30, 90];

/** `?days=7|30|90` (default 30): what got handled, how it was shared, and schedules worth adjusting. */
stats.get("/stats", async (c) => {
  const days = Number(c.req.query("days") ?? 30);
  if (!WINDOWS.includes(days)) throw new ApiError(400, "invalid_days", `days must be one of ${WINDOWS.join(", ")}`);
  return c.json(await computeStats(c.env.DB, c.get("auth").householdId, c.get("today"), days));
});
