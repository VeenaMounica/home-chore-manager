import { Hono } from "hono";
import { cors } from "hono/cors";
import type { AppEnv, AppOptions } from "./env";
import { requireAuth } from "./lib/auth";
import { ApiError, errorHandler } from "./lib/errors";
import { accountRoutes, publicAuthRoutes } from "./routes/auth";
import { chores } from "./routes/chores";
import { digestRoutes } from "./routes/digest";
import { household } from "./routes/household";
import { stats } from "./routes/stats";

export function createApp(options: AppOptions = {}) {
  const app = new Hono<AppEnv>();

  app.onError(errorHandler);
  app.notFound((c) => errorHandler(new ApiError(404, "not_found", "No such endpoint"), c));

  // The native app doesn't need CORS; this is for the web build (dev now, a web app later).
  // Any origin is fine because auth is a bearer header, never a cookie.
  app.use(
    "/api/*",
    cors({ origin: "*", allowHeaders: ["Authorization", "Content-Type"], allowMethods: ["GET", "POST", "PATCH", "DELETE"] }),
  );

  app.get("/api/health", (c) => c.json({ ok: true }));
  // Sign-in is the only other thing that works without a token.
  app.route("/api", publicAuthRoutes(options));

  app.use("/api/*", requireAuth(options));
  app.route("/api", household);
  app.route("/api", chores);
  app.route("/api", stats);
  app.route("/api", accountRoutes(options));
  app.route("/api", digestRoutes(options));

  return app;
}
