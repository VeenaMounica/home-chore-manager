import { env } from "cloudflare:test";
import { createApp } from "../src/app";
import type { PushMessage, Pusher } from "../src/digest/push";
import type { OutgoingEmail, Sender } from "../src/digest/send";
import { generateToken, hashToken } from "../src/lib/tokens";

/** Mutable clock shared by the app under test. Default: 08:00 in Berlin on 2026-12-17. */
export const clock = { now: new Date("2026-12-17T07:00:00Z") };
export const setNow = (iso: string) => {
  clock.now = new Date(iso);
};

/** Fake email sender: records every email; `failFor` makes sends to those addresses fail. */
export const outbox: OutgoingEmail[] = [];
export const mail = { failFor: new Set<string>() };
export const fakeSender: Sender = async (email) => {
  if (mail.failFor.has(email.to)) return { ok: false, error: "simulated failure" };
  outbox.push(email);
  return { ok: true, id: `email-${outbox.length}` };
};

/** Fake push sender: records every message; tokens in `gone` report DeviceNotRegistered. */
export const pushbox: PushMessage[] = [];
export const pushes = { gone: new Set<string>() };
export const fakePusher: Pusher = async (messages) =>
  messages.map((m) => {
    if (pushes.gone.has(m.to)) return { ok: false, error: "DeviceNotRegistered", unregistered: true };
    pushbox.push(m);
    return { ok: true, id: `ticket-${pushbox.length}` };
  });

const app = createApp({ now: () => clock.now, sender: fakeSender, pusher: fakePusher });

export interface Fixture {
  householdId: string;
  ownerToken: string;
  memberToken: string;
  ownerId: string;
  memberId: string;
}

/** A fresh household with two users, so tests never share data. */
export async function createFixture(timezone = "Europe/Berlin"): Promise<Fixture> {
  const householdId = crypto.randomUUID();
  const ownerId = crypto.randomUUID();
  const memberId = crypto.randomUUID();
  const ownerToken = generateToken();
  const memberToken = generateToken();
  const tag = householdId.slice(0, 8);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO households (id, name, timezone) VALUES (?, 'Home', ?)").bind(householdId, timezone),
    env.DB.prepare("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'Owner')").bind(ownerId, `owner-${tag}@example.com`),
    env.DB.prepare("INSERT INTO users (id, email, display_name) VALUES (?, ?, 'Member')").bind(memberId, `member-${tag}@example.com`),
    env.DB.prepare("INSERT INTO household_members (household_id, user_id, role) VALUES (?, ?, 'owner')").bind(householdId, ownerId),
    env.DB.prepare("INSERT INTO household_members (household_id, user_id, role) VALUES (?, ?, 'member')").bind(householdId, memberId),
    env.DB.prepare("INSERT INTO api_tokens (token_hash, user_id) VALUES (?, ?)").bind(await hashToken(ownerToken), ownerId),
    env.DB.prepare("INSERT INTO api_tokens (token_hash, user_id) VALUES (?, ?)").bind(await hashToken(memberToken), memberId),
  ]);
  return { householdId, ownerToken, memberToken, ownerId, memberId };
}

export async function api<T = any>(
  method: string,
  path: string,
  opts: { token?: string | null; body?: unknown } = {},
): Promise<{ status: number; body: T }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  if (opts.body !== undefined) headers["Content-Type"] = "application/json";
  const res = await app.request(
    path,
    { method, headers, body: opts.body === undefined ? null : JSON.stringify(opts.body) },
    // The per-IP sign-in limit would throttle the suite; it has its own test.
    { ...env, AUTH_LIMITER: undefined },
  );
  const text = await res.text();
  return { status: res.status, body: (text ? JSON.parse(text) : null) as T };
}

export async function createChore(token: string, body: Record<string, unknown>) {
  const res = await api("POST", "/api/chores", { token, body });
  if (res.status !== 201) throw new Error(`createChore failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body.chore;
}
