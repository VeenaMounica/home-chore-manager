import { CHORE_CATEGORIES, INTERVAL_UNITS, MAX_INTERVAL_COUNT, isLocalDate, isValidTimeZone } from "@homechore/core";
import type { Context } from "hono";
import { z } from "zod";
import { ApiError } from "./errors";

export const localDate = z.string().refine(isLocalDate, "Expected a date as YYYY-MM-DD");

export const interval = z.strictObject({
  unit: z.enum(INTERVAL_UNITS as ["day", "week", "month"]),
  count: z.number().int().min(1).max(MAX_INTERVAL_COUNT),
});

const title = z.string().trim().min(1, "Title is required").max(100);
const notes = z.string().trim().max(1000).nullable();
const category = z.enum(CHORE_CATEGORIES).nullable();

export const createChoreBody = z.strictObject({
  title,
  category: category.optional(),
  notes: notes.optional(),
  interval,
  lastDoneOn: localDate.optional(),
  firstDueOn: localDate.optional(),
});

export const updateChoreBody = z
  .strictObject({
    title: title.optional(),
    category: category.optional(),
    notes: notes.optional(),
    interval: interval.optional(),
    isActive: z.boolean().optional(),
    nextDueDate: localDate.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");

export const completeBody = z.strictObject({
  completedOn: localDate.optional(),
  note: z.string().trim().max(500).optional(),
});

export const postponeBody = z.strictObject({
  days: z.number().int().min(1).max(MAX_INTERVAL_COUNT),
});

export const updateHouseholdBody = z
  .strictObject({
    name: z.string().trim().min(1).max(80).optional(),
    timezone: z.string().refine(isValidTimeZone, "Unknown timezone").optional(),
    digestHour: z.number().int().min(0).max(23).optional(),
    /** 0 = Sunday … 6 = Saturday; null turns the weekly recap off. */
    weeklyDigestDow: z.number().int().min(0).max(6).nullable().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");

export const updateMeBody = z
  .strictObject({
    displayName: z.string().trim().min(1).max(60).optional(),
    emailDigest: z.boolean().optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "Nothing to update");

const expoPushToken = z.string().regex(/^Expo(nent)?PushToken\[[^\]]+\]$/, "Expected an Expo push token").max(200);

export const registerPushBody = z.strictObject({
  token: expoPushToken,
  platform: z.enum(["android", "ios"]),
});

export const unregisterPushBody = z.strictObject({ token: expoPushToken });

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")).pipe(z.string().max(254));
const deviceLabel = z.string().trim().max(60).optional();

export const emailStartBody = z.strictObject({ email });
export const emailVerifyBody = z.strictObject({
  email,
  code: z.string().trim().regex(/^\d{6}$/, "The code is 6 digits"),
  deviceLabel,
});
export const redeemBody = z.strictObject({ code: z.string().trim().min(1).max(20), deviceLabel });

export const inviteBody = z.union([
  z.strictObject({ userId: z.string().min(1).max(64) }),
  z.strictObject({ email, displayName: z.string().trim().min(1).max(60) }),
]);

/** Parses a JSON body (an empty body counts as `{}`) against a schema. */
export async function parseBody<T extends z.ZodType>(c: Context, schema: T): Promise<z.output<T>> {
  const text = await c.req.text();
  let raw: unknown = {};
  if (text.trim() !== "") {
    try {
      raw = JSON.parse(text);
    } catch {
      throw new ApiError(400, "invalid_json", "Request body is not valid JSON");
    }
  }
  return schema.parse(raw);
}
