import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { expoPusher } from "../src/digest/push";
import { renderPush } from "../src/digest/render";
import { runDigests, type DigestKind } from "../src/digest/run";
import { renderWeekly } from "../src/digest/weekly";
import { api, createChore, createFixture, fakePusher, fakeSender, mail, outbox, pushbox, pushes, setNow, type Fixture } from "./helpers";

const weekly = { unit: "week", count: 1 } as const;
const fiveDays = { unit: "day", count: 5 } as const;
const tokenA = "ExponentPushToken[aaaaaaaaaaaaaaaaaaaaaa]";
const tokenB = "ExponentPushToken[bbbbbbbbbbbbbbbbbbbbbb]";

let f: Fixture;
beforeEach(async () => {
  setNow("2026-12-17T07:00:00Z"); // Thursday, 08:00 Berlin
  outbox.length = 0;
  pushbox.length = 0;
  mail.failFor.clear();
  pushes.gone.clear();
  f = await createFixture();
});

const tag = () => f.householdId.slice(0, 8);
const mineEmails = () => outbox.filter((e) => e.to.endsWith(`-${tag()}@example.com`));
const minePushes = () => pushbox.filter((m) => m.to === tokenA || m.to === tokenB);

async function run(iso: string, kind: DigestKind) {
  const outcomes = await runDigests(env, new Date(iso), { sender: fakeSender, pusher: fakePusher });
  const { householdId: _h, kind: _k, ...rest } = outcomes.find((o) => o.householdId === f.householdId && o.kind === kind)!;
  return rest;
}

const register = (token: string, who = f.ownerToken) =>
  api("POST", "/api/push-tokens", { token: who, body: { token, platform: "android" } });

async function complete(token: string, choreId: string, completedOn: string) {
  const res = await api("POST", `/api/chores/${choreId}/complete`, { token, body: { completedOn } });
  if (res.status !== 200) throw new Error(`complete failed: ${res.status} ${JSON.stringify(res.body)}`);
}

// ── Push ─────────────────────────────────────────────────────────────────────

describe("push tokens", () => {
  it("registers, re-registers idempotently and shows the device count", async () => {
    expect((await register(tokenA)).status).toBe(204);
    expect((await register(tokenA)).status).toBe(204);
    const me = await api("GET", "/api/me", { token: f.ownerToken });
    expect(me.body.household.members.find((m: any) => m.id === f.ownerId).pushDevices).toBe(1);
  });

  it("moves a token to whoever registers it last", async () => {
    await register(tokenA, f.ownerToken);
    await register(tokenA, f.memberToken);
    const row = await env.DB.prepare("SELECT user_id FROM push_tokens WHERE token = ?").bind(tokenA).first();
    expect(row).toEqual({ user_id: f.memberId });
  });

  it("rejects things that aren't Expo push tokens", async () => {
    const res = await api("POST", "/api/push-tokens", { token: f.ownerToken, body: { token: "abc", platform: "android" } });
    expect(res.status).toBe(400);
  });

  it("only lets you remove your own token", async () => {
    await register(tokenA, f.ownerToken);
    await api("DELETE", "/api/push-tokens", { token: f.memberToken, body: { token: tokenA } });
    expect(await env.DB.prepare("SELECT 1 FROM push_tokens WHERE token = ?").bind(tokenA).first()).not.toBeNull();
    await api("DELETE", "/api/push-tokens", { token: f.ownerToken, body: { token: tokenA } });
    expect(await env.DB.prepare("SELECT 1 FROM push_tokens WHERE token = ?").bind(tokenA).first()).toBeNull();
  });
});

describe("morning push", () => {
  it("pushes every member's phone once, independently of the email", async () => {
    await register(tokenA, f.ownerToken);
    await register(tokenB, f.memberToken);
    await createChore(f.ownerToken, { title: "Bath towels", interval: fiveDays, firstDueOn: "2026-12-15" });
    await createChore(f.ownerToken, { title: "Hair oil", interval: weekly, firstDueOn: "2026-12-17" });
    mail.failFor.add(`owner-${tag()}@example.com`).add(`member-${tag()}@example.com`);

    expect(await run("2026-12-17T06:00:00Z", "push")).toEqual({ result: "sent", sent: 2, errors: [] });
    expect(minePushes().map((m) => m.to).sort()).toEqual([tokenA, tokenB]);
    expect(minePushes()[0]).toMatchObject({ title: "2 chores to do today (1 overdue)", body: "Bath towels, Hair oil" });

    // The email failed and gets retried next hour; the push must not repeat.
    expect(await run("2026-12-17T07:00:00Z", "push")).toEqual({ result: "already_handled" });
    expect(minePushes()).toHaveLength(2);
  });

  it("skips without devices or when nothing is due", async () => {
    await createChore(f.ownerToken, { title: "Hair oil", interval: weekly, firstDueOn: "2026-12-17" });
    expect(await run("2026-12-17T06:00:00Z", "push")).toEqual({ result: "skipped", reason: "no devices" });

    const g = await createFixture();
    await api("POST", "/api/push-tokens", { token: g.ownerToken, body: { token: tokenA, platform: "android" } });
    const outcomes = await runDigests(env, new Date("2026-12-17T06:00:00Z"), { sender: fakeSender, pusher: fakePusher });
    expect(outcomes.find((o) => o.householdId === g.householdId && o.kind === "push")).toMatchObject({
      result: "skipped",
      reason: "nothing due",
    });
  });

  it("forgets phones that uninstalled the app", async () => {
    await register(tokenA, f.ownerToken);
    await register(tokenB, f.memberToken);
    await createChore(f.ownerToken, { title: "Hair oil", interval: weekly, firstDueOn: "2026-12-17" });
    pushes.gone.add(tokenB);
    expect(await run("2026-12-17T06:00:00Z", "push")).toMatchObject({ result: "sent", sent: 1 });
    expect(await env.DB.prepare("SELECT 1 FROM push_tokens WHERE token = ?").bind(tokenB).first()).toBeNull();
    expect(await env.DB.prepare("SELECT last_sent_at FROM push_tokens WHERE token = ?").bind(tokenA).first()).not.toEqual({
      last_sent_at: null,
    });
  });

  it("test push goes to the caller's phones only, even with nothing due", async () => {
    expect((await api("POST", "/api/push/test", { token: f.memberToken })).status).toBe(409);
    await register(tokenA, f.ownerToken);
    await register(tokenB, f.memberToken);
    const res = await api("POST", "/api/push/test", { token: f.memberToken });
    expect(res).toEqual({ status: 200, body: { devices: 1, title: "HomeChore notifications are on" } });
    expect(minePushes().map((m) => m.to)).toEqual([tokenB]);
  });
});

describe("renderPush", () => {
  const c = (title: string, nextDueDate: string) => ({ title, nextDueDate, interval: weekly });

  it("lists overdue first and truncates long lists", () => {
    expect(renderPush([c("Later", "2026-12-20")], "2026-12-17")).toBeNull();
    expect(renderPush([c("Oil", "2026-12-17"), c("Towels", "2026-12-10")], "2026-12-17")).toEqual({
      title: "2 chores to do today (1 overdue)",
      body: "Towels, Oil",
    });
    const many = Array.from({ length: 20 }, (_, i) => c(`A fairly long chore name ${i}`, "2026-12-17"));
    const body = renderPush(many, "2026-12-17")!.body;
    expect(body.length).toBeLessThanOrEqual(160);
    expect(body).toMatch(/ \+\d+ more$/);
  });
});

describe("expoPusher", () => {
  it("posts messages to the digest channel and maps tickets", async () => {
    let sent: any[] = [];
    const fetchImpl = (async (_url: string, init: RequestInit) => {
      sent = JSON.parse(init.body as string);
      return Response.json({
        data: [
          { status: "ok", id: "t1" },
          { status: "error", message: "gone", details: { error: "DeviceNotRegistered" } },
        ],
      });
    }) as unknown as typeof fetch;
    const tickets = await expoPusher(fetchImpl)([
      { to: tokenA, title: "T", body: "B" },
      { to: tokenB, title: "T", body: "B" },
    ]);
    expect(sent[0]).toMatchObject({ to: tokenA, title: "T", body: "B", channelId: "digest" });
    expect(tickets).toEqual([
      { ok: true, id: "t1" },
      { ok: false, error: "DeviceNotRegistered", unregistered: true },
    ]);
  });

  it("fails every message in a rejected request", async () => {
    const fetchImpl = (async () => Response.json({ errors: [{ message: "bad" }] }, { status: 400 })) as unknown as typeof fetch;
    expect(await expoPusher(fetchImpl)([{ to: tokenA, title: "T", body: "B" }])).toEqual([
      { ok: false, error: "Expo 400: bad", unregistered: false },
    ]);
  });
});

// ── Weekly recap ─────────────────────────────────────────────────────────────

describe("weekly recap", () => {
  const SUNDAY = "2026-12-20";

  it("goes out on the chosen weekday only, once, to every member", async () => {
    await api("PATCH", "/api/household", { token: f.ownerToken, body: { weeklyDigestDow: 0 } });
    const towels = await createChore(f.ownerToken, { title: "Bath towels", interval: fiveDays, firstDueOn: "2026-12-14" });
    await createChore(f.ownerToken, { title: "Duvets", interval: { unit: "day", count: 15 }, firstDueOn: "2026-12-24" });
    setNow(`${SUNDAY}T07:00:00Z`);
    await complete(f.memberToken, towels.id, "2026-12-15");
    await complete(f.ownerToken, towels.id, "2026-12-20");

    expect(await run("2026-12-19T06:00:00Z", "weekly")).toEqual({ result: "not_due" }); // Saturday
    expect(await run(`${SUNDAY}T06:00:00Z`, "weekly")).toEqual({ result: "sent", sent: 2, errors: [] });
    const recap = mineEmails().find((e) => e.idempotencyKey.includes(":weekly:"))!;
    expect(recap.subject).toBe("Your week: 2 chores handled");
    expect(recap.text).toContain("2 chores handled, 1 on time. Shared: Owner 1, Member 1.");
    expect(recap.text).toContain("- Bath towels ×2");
    expect(recap.text).toContain("- Thu 24 December: Duvets");
    expect(await run(`${SUNDAY}T07:00:00Z`, "weekly")).toEqual({ result: "already_handled" });
  });

  it("is off when the weekday is null and skips a quiet week", async () => {
    expect(await run("2026-12-17T06:00:00Z", "weekly")).toEqual({ result: "not_due" }); // fixture has it off
    await api("PATCH", "/api/household", { token: f.ownerToken, body: { weeklyDigestDow: 4 } });
    expect(await run("2026-12-17T06:00:00Z", "weekly")).toEqual({ result: "skipped", reason: "quiet week" });
  });

  it("can be previewed and test-sent", async () => {
    await createChore(f.ownerToken, { title: "Hair oil", interval: weekly, firstDueOn: "2026-12-19" });
    const preview = await api("POST", "/api/digest/preview?kind=weekly", { token: f.ownerToken });
    expect(preview.body).toMatchObject({ kind: "weekly", email: { subject: "The week ahead: 1 chore" } });
    const sent = await api("POST", "/api/digest/test?kind=weekly", { token: f.ownerToken });
    expect(sent.status).toBe(200);
    expect((await api("POST", "/api/digest/preview?kind=monthly", { token: f.ownerToken })).status).toBe(400);
  });

  it("renders adjustment suggestions", () => {
    const email = renderWeekly({
      householdName: "Home",
      today: "2026-12-20",
      handled: 1,
      onTime: 1,
      byMember: [{ userId: "u", displayName: "Veena", count: 1 }],
      done: [{ title: "Towels", times: 1 }],
      ahead: [],
      suggestions: [{ choreId: "c", title: "Towels", interval: fiveDays, suggested: weekly, typicalDays: 7 }],
    })!;
    expect(email.text).toContain("1 chore handled, 1 on time.");
    expect(email.text).not.toContain("Shared:");
    expect(email.text).toContain("- Towels: done about every 7 days, set to every 5 days.");
    expect(email.html).toContain("Try weekly.");
  });
});

// ── Stats and settings ───────────────────────────────────────────────────────

describe("stats", () => {
  it("counts what was handled, by whom, on time, and what's overdue now", async () => {
    const towels = await createChore(f.ownerToken, { title: "Bath towels", interval: fiveDays, firstDueOn: "2026-11-01" });
    await createChore(f.ownerToken, { title: "Sofa covers", interval: { unit: "month", count: 1 }, firstDueOn: "2026-12-10" });
    // Done weekly although set to every 5 days: 3 late, plus one on time.
    for (const [i, d] of ["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29"].entries()) {
      await complete(i % 2 ? f.memberToken : f.ownerToken, towels.id, d);
    }

    const res = await api("GET", "/api/stats?days=30", { token: f.memberToken });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ today: "2026-12-17", days: 30, since: "2026-11-18", handled: 2, onTime: 0 });
    expect(res.body.byMember).toEqual([
      { userId: f.ownerId, displayName: "Owner", count: 1 },
      { userId: f.memberId, displayName: "Member", count: 1 },
    ]);
    expect(res.body).toMatchObject({ active: 2, overdue: 2 }); // towels due Dec 4, sofa covers Dec 10
    expect(res.body.suggestions).toEqual([
      { choreId: towels.id, title: "Bath towels", interval: fiveDays, suggested: weekly, typicalDays: 7 },
    ]);
    expect((await api("GET", "/api/stats?days=90", { token: f.memberToken })).body.handled).toBe(5);
  });

  it("only allows the offered windows", async () => {
    expect((await api("GET", "/api/stats?days=12", { token: f.ownerToken })).status).toBe(400);
  });
});

describe("settings", () => {
  it("lets each member turn their own digest email off", async () => {
    const res = await api("PATCH", "/api/me", { token: f.memberToken, body: { emailDigest: false } });
    expect(res.body.user.emailDigest).toBe(false);
    const members = (await api("GET", "/api/me", { token: f.ownerToken })).body.household.members;
    expect(members.find((m: any) => m.id === f.memberId).emailDigest).toBe(false);
    expect(members.find((m: any) => m.id === f.ownerId).emailDigest).toBe(true);
  });

  it("sets and clears the weekly recap day", async () => {
    let res = await api("PATCH", "/api/household", { token: f.ownerToken, body: { weeklyDigestDow: 0 } });
    expect(res.body.household.weeklyDigestDow).toBe(0);
    res = await api("PATCH", "/api/household", { token: f.ownerToken, body: { name: "Flat" } });
    expect(res.body.household.weeklyDigestDow).toBe(0);
    res = await api("PATCH", "/api/household", { token: f.ownerToken, body: { weeklyDigestDow: null } });
    expect(res.body.household.weeklyDigestDow).toBeNull();
    expect((await api("PATCH", "/api/household", { token: f.ownerToken, body: { weeklyDigestDow: 7 } })).status).toBe(400);
  });
});
