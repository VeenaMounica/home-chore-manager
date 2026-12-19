import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { renderDigest, type DigestChore } from "../src/digest/render";
import { runDigests, type DigestKind } from "../src/digest/run";
import { resendSender, type OutgoingEmail } from "../src/digest/send";
import { api, createChore, createFixture, fakePusher, fakeSender, mail, outbox, pushbox, pushes, setNow, type Fixture } from "./helpers";

const weekly = { unit: "week", count: 1 } as const;
const TODAY = "2026-12-17";

let f: Fixture;
beforeEach(async () => {
  setNow("2026-12-17T07:00:00Z");
  outbox.length = 0;
  pushbox.length = 0;
  mail.failFor.clear();
  pushes.gone.clear();
  f = await createFixture();
});

const ownerEmail = () => `owner-${f.householdId.slice(0, 8)}@example.com`;
const memberEmail = () => `member-${f.householdId.slice(0, 8)}@example.com`;
const mine = () => outbox.filter((e) => e.to === ownerEmail() || e.to === memberEmail());

async function runAll(iso: string, { withEmail = true } = {}) {
  const outcomes = await runDigests(env, new Date(iso), { sender: withEmail ? fakeSender : undefined, pusher: fakePusher });
  return outcomes.filter((o) => o.householdId === f.householdId);
}
async function run(iso: string, kind: DigestKind = "daily") {
  const { householdId: _h, kind: _k, ...rest } = (await runAll(iso)).find((o) => o.kind === kind)!;
  return rest;
}

async function logRow(kind: DigestKind = "daily") {
  return env.DB.prepare("SELECT * FROM digest_log WHERE household_id = ? AND kind = ?")
    .bind(f.householdId, kind)
    .first<{ status: string; error: string | null; resend_id: string | null; local_date: string }>();
}

async function seedDueChores() {
  await createChore(f.ownerToken, { title: "Bath towels", interval: { unit: "day", count: 5 }, firstDueOn: "2026-12-15" });
  await createChore(f.ownerToken, { title: "Hair oil", interval: weekly, firstDueOn: TODAY });
  await createChore(f.ownerToken, { title: "Later", interval: weekly, firstDueOn: "2026-12-20" });
}

describe("renderDigest", () => {
  const chore = (title: string, nextDueDate: string): DigestChore => ({ title, nextDueDate, interval: weekly });

  it("returns null when nothing is overdue or due today", () => {
    expect(renderDigest([], TODAY, "Home")).toBeNull();
    expect(renderDigest([chore("Later", "2026-12-18")], TODAY, "Home")).toBeNull();
  });

  it("counts overdue and today's chores and leaves upcoming ones out", () => {
    const email = renderDigest(
      [chore("Towels", "2026-12-15"), chore("Oil", TODAY), chore("Sheets", TODAY), chore("Later", "2026-12-18")],
      TODAY,
      "Home",
    )!;
    expect(email.subject).toBe("3 chores to do today (1 overdue)");
    expect(email.text).toContain("OVERDUE\n- Towels (2 days overdue, weekly)");
    expect(email.text).toContain("- Oil (Due today, weekly)");
    expect(email.text).toContain("Home · Thursday, 17 December");
    expect(email.text).not.toContain("Later");
    expect(email.html).not.toContain("Later");
  });

  it("uses a singular subject without an overdue note when nothing is late", () => {
    expect(renderDigest([chore("Oil", TODAY)], TODAY, "Home")!.subject).toBe("1 chore to do today");
  });

  it("escapes HTML in titles and the household name", () => {
    const email = renderDigest([chore(`<b>"Tom & Jerry"</b>`, TODAY)], TODAY, "<Home>")!;
    expect(email.html).toContain("&lt;b&gt;&quot;Tom &amp; Jerry&quot;&lt;/b&gt;");
    expect(email.html).toContain("&lt;Home&gt;");
    expect(email.html).not.toContain("<b>");
  });
});

describe("resendSender", () => {
  const email: OutgoingEmail = { from: "A <a@x.dev>", to: "b@x.dev", subject: "S", html: "<p>h</p>", text: "t", idempotencyKey: "k1" };

  it("posts to Resend with the API key and idempotency key", async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const fetchImpl = (async (url: string, init: RequestInit) => {
      seen = { url, init };
      return Response.json({ id: "re_123" });
    }) as unknown as typeof fetch;
    expect(await resendSender("key", fetchImpl)(email)).toEqual({ ok: true, id: "re_123" });
    expect(seen!.url).toBe("https://api.resend.com/emails");
    const headers = seen!.init.headers as Record<string, string>;
    expect(headers.Authorization).toBe("Bearer key");
    expect(headers["Idempotency-Key"]).toBe("k1");
    expect(JSON.parse(seen!.init.body as string)).toEqual({ from: email.from, to: ["b@x.dev"], subject: "S", html: "<p>h</p>", text: "t" });
  });

  it("reports Resend's error message", async () => {
    const fetchImpl = (async () =>
      Response.json({ name: "validation_error", message: "You can only send testing emails to your own email address" }, { status: 403 })) as unknown as typeof fetch;
    expect(await resendSender("key", fetchImpl)(email)).toEqual({
      ok: false,
      error: "Resend 403: You can only send testing emails to your own email address",
    });
  });

  it("reports network failures instead of throwing", async () => {
    const fetchImpl = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await resendSender("key", fetchImpl)(email)).toEqual({ ok: false, error: "Resend request failed: offline" });
  });
});

describe("daily email", () => {
  it("does nothing before the household's digest hour", async () => {
    await seedDueChores();
    expect(await run("2026-12-17T05:30:00Z")).toEqual({ result: "not_due" }); // 06:30 Berlin
    expect(mine()).toHaveLength(0);
    expect(await logRow()).toBeNull();
  });

  it("sends one email per member at the digest hour, then never again that day", async () => {
    await seedDueChores();
    const first = await run("2026-12-17T06:00:00Z"); // 07:00 Berlin
    expect(first).toEqual({ result: "sent", sent: 2, errors: [] });
    expect(mine().map((e) => e.to).sort()).toEqual([memberEmail(), ownerEmail()].sort());
    expect(mine()[0]!.subject).toBe("2 chores to do today (1 overdue)");
    expect(mine()[0]!.from).toBe(env.MAIL_FROM);
    expect(mine().map((e) => e.idempotencyKey).sort()).toEqual(
      [`${f.householdId}:daily:${TODAY}:${f.memberId}`, `${f.householdId}:daily:${TODAY}:${f.ownerId}`].sort(),
    );
    expect(await logRow()).toMatchObject({ status: "sent", local_date: TODAY, error: null });

    expect(await run("2026-12-17T07:00:00Z")).toEqual({ result: "already_handled" });
    expect(mine()).toHaveLength(2);
  });

  it("skips (and records it) when nothing is due", async () => {
    await createChore(f.ownerToken, { title: "Later", interval: weekly, firstDueOn: "2026-12-20" });
    expect(await run("2026-12-17T06:00:00Z")).toEqual({ result: "skipped", reason: "nothing due" });
    expect(await logRow()).toMatchObject({ status: "skipped" });
    expect(await run("2026-12-17T07:00:00Z")).toMatchObject({ result: "already_handled" });
    expect(mine()).toHaveLength(0);
  });

  it("retries next hour when every send failed", async () => {
    await seedDueChores();
    mail.failFor.add(ownerEmail()).add(memberEmail());
    const failed = await run("2026-12-17T06:00:00Z");
    expect(failed).toMatchObject({ result: "failed", sent: 0 });
    expect(await logRow()).toMatchObject({ status: "failed" });
    expect((await logRow())!.error).toContain("simulated failure");

    mail.failFor.clear();
    expect(await run("2026-12-17T07:00:00Z")).toMatchObject({ result: "sent", sent: 2 });
    expect(await logRow()).toMatchObject({ status: "sent", error: null });
  });

  it("counts a partial delivery as sent and doesn't re-email the others", async () => {
    await seedDueChores();
    mail.failFor.add(memberEmail());
    expect(await run("2026-12-17T06:00:00Z")).toMatchObject({ result: "sent", sent: 1 });
    expect((await logRow())!.error).toContain(memberEmail());
    expect(await run("2026-12-17T07:00:00Z")).toMatchObject({ result: "already_handled" });
    expect(mine()).toHaveLength(1);
  });

  it("gives up after the catch-up window", async () => {
    await seedDueChores();
    expect(await run("2026-12-17T10:00:00Z")).toMatchObject({ result: "not_due" }); // 11:00 Berlin
  });

  it("follows daylight saving time", async () => {
    setNow("2026-07-10T05:00:00Z");
    await createChore(f.ownerToken, { title: "Hair oil", interval: weekly, firstDueOn: "2026-07-10" });
    expect(await run("2026-07-10T04:30:00Z")).toMatchObject({ result: "not_due" }); // 06:30 CEST
    expect(await run("2026-07-10T05:00:00Z")).toMatchObject({ result: "sent", sent: 2 }); // 07:00 CEST
  });

  it("leaves out members who turned the digest off", async () => {
    await seedDueChores();
    await env.DB.prepare("UPDATE household_members SET email_digest = 0 WHERE user_id = ?").bind(f.memberId).run();
    expect(await run("2026-12-17T06:00:00Z")).toMatchObject({ result: "sent", sent: 1 });
    expect(mine().map((e) => e.to)).toEqual([ownerEmail()]);
  });

  it("fails (and retries later) when no Resend key is configured", async () => {
    await seedDueChores();
    const outcomes = await runAll("2026-12-17T06:00:00Z", { withEmail: false });
    expect(outcomes.find((o) => o.kind === "daily")).toMatchObject({
      result: "failed",
      errors: ["RESEND_API_KEY is not set"],
    });
    expect(await run("2026-12-17T07:00:00Z")).toMatchObject({ result: "sent" });
  });
});

describe("digest endpoints", () => {
  it("previews today's digest without sending it", async () => {
    let res = await api("POST", "/api/digest/preview", { token: f.memberToken });
    expect(res).toEqual({ status: 200, body: { today: TODAY, kind: "daily", email: null } });

    await seedDueChores();
    res = await api("POST", "/api/digest/preview", { token: f.memberToken });
    expect(res.body.email.subject).toBe("2 chores to do today (1 overdue)");
    expect(outbox).toHaveLength(0);
  });

  it("sends a test digest to the caller only and leaves the morning send alone", async () => {
    await seedDueChores();
    const res = await api("POST", "/api/digest/test", { token: f.memberToken });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ sentTo: memberEmail(), subject: "2 chores to do today (1 overdue)" });
    expect(mine().map((e) => e.to)).toEqual([memberEmail()]);
    expect(mine()[0]!.idempotencyKey).toMatch(/^test:/);
    expect(await logRow()).toBeNull();
  });

  it("returns 409 when there's nothing to send", async () => {
    const res = await api("POST", "/api/digest/test", { token: f.ownerToken });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("nothing_due");
  });

  it("returns 502 when the send fails", async () => {
    await seedDueChores();
    mail.failFor.add(ownerEmail());
    const res = await api("POST", "/api/digest/test", { token: f.ownerToken });
    expect(res.status).toBe(502);
    expect(res.body.error.code).toBe("send_failed");
  });

  it("requires a token", async () => {
    expect((await api("POST", "/api/digest/preview")).status).toBe(401);
  });
});
