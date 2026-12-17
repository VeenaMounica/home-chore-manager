import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { api, createChore, createFixture, setNow, type Fixture } from "./helpers";

const weekly = { unit: "week", count: 1 };
const twoWeeks = { unit: "week", count: 2 };

let f: Fixture;
beforeEach(async () => {
  setNow("2026-12-17T07:00:00Z"); // 08:00 Thursday Dec 17 in Berlin
  f = await createFixture();
});

describe("auth", () => {
  it("health check needs no token", async () => {
    expect(await api("GET", "/api/health")).toEqual({ status: 200, body: { ok: true } });
  });

  it.each([
    ["no header", null],
    ["unknown token", "hc_" + "x".repeat(43)],
    ["malformed token", "not-a-token"],
  ])("rejects %s with 401", async (_label, token) => {
    const res = await api("GET", "/api/chores", { token });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe("unauthorized");
  });

  it("returns the user, household and today's date in the household timezone", async () => {
    setNow("2026-12-16T23:30:00Z"); // already Dec 17 in Berlin
    const res = await api("GET", "/api/me", { token: f.memberToken });
    expect(res.status).toBe(200);
    expect(res.body.today).toBe("2026-12-17");
    expect(res.body.user).toMatchObject({ id: f.memberId, role: "member", displayName: "Member" });
    expect(res.body.household).toMatchObject({ id: f.householdId, timezone: "Europe/Berlin", digestHour: 7 });
    expect(res.body.household.members).toHaveLength(2);
  });

  it("records when a token was last used", async () => {
    await api("GET", "/api/me", { token: f.ownerToken });
    const row = await env.DB.prepare("SELECT last_used_at FROM api_tokens WHERE user_id = ?")
      .bind(f.ownerId)
      .first<{ last_used_at: string }>();
    expect(row?.last_used_at).toBe("2026-12-17T07:00:00.000Z");
  });

  it("keeps households apart", async () => {
    const other = await createFixture();
    const chore = await createChore(other.ownerToken, { title: "Their chore", interval: weekly });
    expect((await api("GET", `/api/chores/${chore.id}`, { token: f.ownerToken })).status).toBe(404);
    expect((await api("POST", `/api/chores/${chore.id}/complete`, { token: f.ownerToken })).status).toBe(404);
    expect((await api("GET", "/api/chores", { token: f.ownerToken })).body.chores).toEqual([]);
  });

  it("returns JSON 404 for unknown endpoints", async () => {
    const res = await api("GET", "/api/nope", { token: f.ownerToken });
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe("not_found");
  });
});

describe("creating chores", () => {
  it("defaults to due today", async () => {
    const chore = await createChore(f.ownerToken, { title: "Towels", category: "towels", interval: { unit: "day", count: 5 } });
    expect(chore).toMatchObject({
      title: "Towels",
      category: "towels",
      interval: { unit: "day", count: 5 },
      nextDueDate: "2026-12-17",
      lastCompletedOn: null,
      isActive: true,
      status: { kind: "due_today" },
    });
  });

  it("schedules from 'last done on' and records it in history", async () => {
    const chore = await createChore(f.ownerToken, { title: "Bedsheets", interval: { unit: "day", count: 15 }, lastDoneOn: "2026-12-10" });
    expect(chore.nextDueDate).toBe("2026-12-25");
    expect(chore.lastCompletedOn).toBe("2026-12-10");
    const history = await api("GET", `/api/chores/${chore.id}/completions`, { token: f.ownerToken });
    expect(history.body.completions).toHaveLength(1);
    expect(history.body.completions[0]).toMatchObject({ completedOn: "2026-12-10", completedByName: "Owner" });
  });

  it("accepts a first due date", async () => {
    const chore = await createChore(f.ownerToken, { title: "Sofa covers", interval: { unit: "month", count: 1 }, firstDueOn: "2026-12-20" });
    expect(chore.status).toEqual({ kind: "upcoming", daysUntil: 3 });
  });

  it.each([
    ["missing title", { interval: weekly }],
    ["blank title", { title: "  ", interval: weekly }],
    ["zero interval", { title: "X", interval: { unit: "day", count: 0 } }],
    ["unknown unit", { title: "X", interval: { unit: "year", count: 1 } }],
    ["bad date", { title: "X", interval: weekly, lastDoneOn: "2026-02-30" }],
    ["future last-done", { title: "X", interval: weekly, lastDoneOn: "2026-12-18" }],
    ["both dates", { title: "X", interval: weekly, lastDoneOn: "2026-12-10", firstDueOn: "2026-12-20" }],
    ["unknown field", { title: "X", interval: weekly, colour: "red" }],
    ["unknown category", { title: "X", interval: weekly, category: "garage" }],
  ])("rejects %s with 400", async (_label, body) => {
    const res = await api("POST", "/api/chores", { token: f.ownerToken, body });
    expect(res.status).toBe(400);
  });
});

describe("listing", () => {
  it("sorts by urgency and includes due status", async () => {
    await createChore(f.ownerToken, { title: "Upcoming", interval: weekly, firstDueOn: "2026-12-19" });
    await createChore(f.ownerToken, { title: "Overdue", interval: weekly, lastDoneOn: "2026-12-07" });
    await createChore(f.ownerToken, { title: "Today", interval: weekly });

    const res = await api("GET", "/api/chores", { token: f.memberToken });
    expect(res.body.today).toBe("2026-12-17");
    expect(res.body.chores.map((c: any) => [c.title, c.status])).toEqual([
      ["Overdue", { kind: "overdue", daysOverdue: 3 }],
      ["Today", { kind: "due_today" }],
      ["Upcoming", { kind: "upcoming", daysUntil: 2 }],
    ]);
  });

  it("hides paused chores unless asked", async () => {
    const chore = await createChore(f.ownerToken, { title: "Paused", interval: weekly });
    await api("PATCH", `/api/chores/${chore.id}`, { token: f.ownerToken, body: { isActive: false } });
    expect((await api("GET", "/api/chores", { token: f.ownerToken })).body.chores).toHaveLength(0);
    const all = await api("GET", "/api/chores?include=inactive", { token: f.ownerToken });
    expect(all.body.chores).toHaveLength(1);
    expect(all.body.chores[0].isActive).toBe(false);
  });
});

describe("completing", () => {
  it("2 days late → next due shifts 2 days", async () => {
    // Bedsheets every 2 weeks, due Dec 15 (last done Dec 1); washed today, Dec 17.
    const chore = await createChore(f.ownerToken, { title: "Bedsheets", interval: twoWeeks, lastDoneOn: "2026-12-01" });
    expect(chore.status).toEqual({ kind: "overdue", daysOverdue: 2 });

    const res = await api("POST", `/api/chores/${chore.id}/complete`, { token: f.memberToken });
    expect(res.status).toBe(200);
    expect(res.body.alreadyCompleted).toBe(false);
    expect(res.body.chore).toMatchObject({ nextDueDate: "2026-12-31", lastCompletedOn: "2026-12-17" });
    expect(res.body.completion).toMatchObject({ completedOn: "2026-12-17", dueDate: "2026-12-15", completedBy: f.memberId });
  });

  it("can be backdated", async () => {
    const chore = await createChore(f.ownerToken, { title: "Towels", interval: { unit: "day", count: 5 } });
    const res = await api("POST", `/api/chores/${chore.id}/complete`, { token: f.ownerToken, body: { completedOn: "2026-12-15" } });
    expect(res.body.chore.nextDueDate).toBe("2026-12-20");
  });

  it("rejects a completion date in the future", async () => {
    const chore = await createChore(f.ownerToken, { title: "Towels", interval: weekly });
    const res = await api("POST", `/api/chores/${chore.id}/complete`, { token: f.ownerToken, body: { completedOn: "2026-12-18" } });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe("invalid_schedule");
  });

  it("completing again the same day (e.g. the other phone) is a no-op", async () => {
    const chore = await createChore(f.ownerToken, { title: "Towels", interval: weekly });
    const first = await api("POST", `/api/chores/${chore.id}/complete`, { token: f.ownerToken });
    const second = await api("POST", `/api/chores/${chore.id}/complete`, { token: f.memberToken });
    expect(second.status).toBe(200);
    expect(second.body.alreadyCompleted).toBe(true);
    expect(second.body.completion.id).toBe(first.body.completion.id);
    expect(second.body.chore.nextDueDate).toBe("2026-12-24");
  });

  it("simultaneous completions never log twice", async () => {
    const chore = await createChore(f.ownerToken, { title: "Towels", interval: weekly });
    const results = await Promise.all([
      api("POST", `/api/chores/${chore.id}/complete`, { token: f.ownerToken }),
      api("POST", `/api/chores/${chore.id}/complete`, { token: f.memberToken }),
    ]);
    for (const r of results) expect([200, 409]).toContain(r.status);
    const count = await env.DB.prepare("SELECT COUNT(*) AS n FROM completions WHERE chore_id = ?")
      .bind(chore.id)
      .first<{ n: number }>();
    expect(count?.n).toBe(1);
  });
});

describe("undo, skip, postpone", () => {
  it("undo restores the previous due date exactly", async () => {
    const chore = await createChore(f.ownerToken, { title: "Bedsheets", interval: twoWeeks, lastDoneOn: "2026-12-01" });
    const done = await api("POST", `/api/chores/${chore.id}/complete`, { token: f.ownerToken });

    const undo = await api("DELETE", `/api/completions/${done.body.completion.id}`, { token: f.memberToken });
    expect(undo.status).toBe(200);
    expect(undo.body.chore).toMatchObject({ nextDueDate: "2026-12-15", lastCompletedOn: "2026-12-01" });

    const history = await api("GET", `/api/chores/${chore.id}/completions`, { token: f.ownerToken });
    expect(history.body.completions.map((c: any) => c.completedOn)).toEqual(["2026-12-01"]);
    expect((await api("DELETE", `/api/completions/${done.body.completion.id}`, { token: f.ownerToken })).status).toBe(404);
  });

  it("history is newest first", async () => {
    const chore = await createChore(f.ownerToken, { title: "Towels", interval: { unit: "day", count: 2 }, lastDoneOn: "2026-12-11" });
    await api("POST", `/api/chores/${chore.id}/complete`, { token: f.ownerToken, body: { completedOn: "2026-12-14" } });
    await api("POST", `/api/chores/${chore.id}/complete`, { token: f.memberToken });
    const res = await api("GET", `/api/chores/${chore.id}/completions?limit=2`, { token: f.ownerToken });
    expect(res.body.completions.map((c: any) => [c.completedOn, c.completedByName])).toEqual([
      ["2026-12-17", "Member"],
      ["2026-12-14", "Owner"],
    ]);
  });

  it("skip moves an overdue chore to today + interval without logging it", async () => {
    const chore = await createChore(f.ownerToken, { title: "Hair oil", interval: weekly, lastDoneOn: "2026-12-05" });
    const res = await api("POST", `/api/chores/${chore.id}/skip`, { token: f.ownerToken });
    expect(res.body.chore).toMatchObject({ nextDueDate: "2026-12-24", lastCompletedOn: "2026-12-05" });
  });

  it("postpone pushes the due date by N days", async () => {
    const chore = await createChore(f.ownerToken, { title: "Hair oil", interval: weekly });
    const res = await api("POST", `/api/chores/${chore.id}/postpone`, { token: f.ownerToken, body: { days: 3 } });
    expect(res.body.chore.nextDueDate).toBe("2026-12-20");
    expect((await api("POST", `/api/chores/${chore.id}/postpone`, { token: f.ownerToken, body: { days: 0 } })).status).toBe(400);
  });
});

describe("editing and deleting", () => {
  it("changing the interval recalculates from the last completion", async () => {
    const chore = await createChore(f.ownerToken, { title: "Duvets", interval: { unit: "month", count: 3 }, lastDoneOn: "2026-12-10" });
    const res = await api("PATCH", `/api/chores/${chore.id}`, { token: f.ownerToken, body: { interval: { unit: "day", count: 15 } } });
    expect(res.status).toBe(200);
    expect(res.body.chore).toMatchObject({ interval: { unit: "day", count: 15 }, nextDueDate: "2026-12-25" });
  });

  it("edits fields and can set the due date directly", async () => {
    const chore = await createChore(f.ownerToken, { title: "Sofa", interval: weekly, notes: "both covers" });
    const res = await api("PATCH", `/api/chores/${chore.id}`, {
      token: f.ownerToken,
      body: { title: "Sofa covers", category: "furniture", notes: null, nextDueDate: "2026-12-28" },
    });
    expect(res.body.chore).toMatchObject({ title: "Sofa covers", category: "furniture", notes: null, nextDueDate: "2026-12-28" });
    expect((await api("PATCH", `/api/chores/${chore.id}`, { token: f.ownerToken, body: {} })).status).toBe(400);
  });

  it("deletes a chore and its history", async () => {
    const chore = await createChore(f.ownerToken, { title: "Temp", interval: weekly, lastDoneOn: "2026-12-10" });
    expect((await api("DELETE", `/api/chores/${chore.id}`, { token: f.ownerToken })).status).toBe(204);
    expect((await api("GET", `/api/chores/${chore.id}`, { token: f.ownerToken })).status).toBe(404);
    const left = await env.DB.prepare("SELECT COUNT(*) AS n FROM completions WHERE chore_id = ?").bind(chore.id).first<{ n: number }>();
    expect(left?.n).toBe(0);
  });
});

describe("household settings", () => {
  it("updates timezone and digest hour", async () => {
    const res = await api("PATCH", "/api/household", { token: f.ownerToken, body: { timezone: "Asia/Kolkata", digestHour: 6 } });
    expect(res.status).toBe(200);
    expect(res.body.household).toMatchObject({ timezone: "Asia/Kolkata", digestHour: 6 });
  });

  it("rejects unknown timezones and bad hours", async () => {
    expect((await api("PATCH", "/api/household", { token: f.ownerToken, body: { timezone: "Mars/Base" } })).status).toBe(400);
    expect((await api("PATCH", "/api/household", { token: f.ownerToken, body: { digestHour: 24 } })).status).toBe(400);
  });

  it("'today' follows the household timezone", async () => {
    await api("PATCH", "/api/household", { token: f.ownerToken, body: { timezone: "America/New_York" } });
    setNow("2026-12-17T03:00:00Z"); // still Dec 16 in New York
    expect((await api("GET", "/api/me", { token: f.ownerToken })).body.today).toBe("2026-12-16");
  });
});

describe("CORS", () => {
  it("answers preflight requests without a token", async () => {
    const res = await api("OPTIONS", "/api/chores");
    expect(res.status).toBe(204);
  });
});
