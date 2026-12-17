import { ScheduleError } from "@homechore/core";
import type { Context } from "hono";
import { HTTPException } from "hono/http-exception";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import { ZodError } from "zod";

export class ApiError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
  }
}

export const notFound = (what = "Resource") => new ApiError(404, "not_found", `${what} not found`);

export const conflict = () =>
  new ApiError(409, "conflict", "This chore was changed by someone else just now. Refresh and try again.");

export function errorHandler(err: Error, c: Context) {
  if (err instanceof ApiError) {
    return c.json({ error: { code: err.code, message: err.message, details: err.details } }, err.status);
  }
  if (err instanceof ZodError) {
    const details = err.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
    return c.json({ error: { code: "invalid_request", message: "Invalid request", details } }, 400);
  }
  if (err instanceof ScheduleError) {
    return c.json({ error: { code: "invalid_schedule", message: err.message } }, 400);
  }
  if (err instanceof HTTPException) {
    return c.json({ error: { code: "http_error", message: err.message } }, err.status);
  }
  console.error("Unhandled error", err);
  return c.json({ error: { code: "internal", message: "Something went wrong" } }, 500);
}
