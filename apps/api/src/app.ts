import { Hono } from "hono";
import type { AppEnv, AppOptions } from "./env";
import { requireAuth } from "./lib/auth";
import { ApiError, errorHandler } from "./lib/errors";
import { chores } from "./routes/chores";
import { household } from "./routes/household";

export function createApp(options: AppOptions = {}) {
  const app = new Hono<AppEnv>();

  app.onError(errorHandler);
  app.notFound((c) => errorHandler(new ApiError(404, "not_found", "No such endpoint"), c));

  app.get("/api/health", (c) => c.json({ ok: true }));

  app.use("/api/*", requireAuth(options));
  app.route("/api", household);
  app.route("/api", chores);

  return app;
}
