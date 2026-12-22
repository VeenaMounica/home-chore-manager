import { env } from "cloudflare:test";
import { beforeEach, describe, expect, it } from "vitest";
import { generateJoinCode, normalizeJoinCode } from "../src/lib/codes";
import { api, createFixture, mail, outbox, setNow, type Fixture } from "./helpers";

let f: Fixture;
beforeEach(async () => {
  setNow("2026-12-17T07:00:00Z");
  outbox.length = 0;
  mail.failFor.clear();
  f = await createFixture();
});

const ownerEmail = () => `owner-${f.householdId.slice(0, 8)}@example.com`;
const memberEmail = () => `member-${f.householdId.slice(0, 8)}@example.com`;
const codeSentTo = (to: string) => {
  const e = [...outbox].reverse().find((m) => m.to === to && m.subject.startsWith("Your HomeChore code"));
  return e?.subject.match(/(\d{6})$/)?.[1];
};

describe("join codes", () => {
  it("look like ABCD-EFGH without look-alike characters, and normalize loosely", () => {
    for (let i = 0; i < 50; i++) expect(generateJoinCode()).toMatch(/^[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/);
    expect(normalizeJoinCode(" abcd efgh ")).toBe("ABCDEFGH");
    expect(normalizeJoinCode("ABCD-EFG0")).toBeNull(); // 0 isn't in the alphabet
    expect(normalizeJoinCode("ABC")).toBeNull();
  });
});

describe("email sign-in", () => {
  it("emails a code that signs you in once", async () => {
    expect(await api("POST", "/api/auth/email/start", { body: { email: ownerEmail().toUpperCase() } })).toEqual({
      status: 200,
      body: { ok: true },
    });
    const code = codeSentTo(ownerEmail())!;
    expect(code).toMatch(/^\d{6}$/);

    const res = await api("POST", "/api/auth/email/verify", { body: { email: ownerEmail(), code, deviceLabel: "Laptop" } });
    expect(res.status).toBe(200);
    const me = await api("GET", "/api/me", { token: res.body.token });
    expect(me.body.user.id).toBe(f.ownerId);

    // Single use.
    expect((await api("POST", "/api/auth/email/verify", { body: { email: ownerEmail(), code } })).status).toBe(400);
  });

  it("answers the same for unknown emails and sends nothing", async () => {
    expect(await api("POST", "/api/auth/email/start", { body: { email: "stranger@example.com" } })).toEqual({
      status: 200,
      body: { ok: true },
    });
    expect(outbox).toHaveLength(0);
    expect((await api("POST", "/api/auth/email/verify", { body: { email: "stranger@example.com", code: "123456" } })).status).toBe(400);
  });

  it("burns the code after 5 wrong guesses", async () => {
    await api("POST", "/api/auth/email/start", { body: { email: ownerEmail() } });
    const code = codeSentTo(ownerEmail())!;
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) {
      expect((await api("POST", "/api/auth/email/verify", { body: { email: ownerEmail(), code: wrong } })).status).toBe(400);
    }
    expect((await api("POST", "/api/auth/email/verify", { body: { email: ownerEmail(), code } })).body.error.code).toBe("invalid_code");
  });

  it("expires codes after 10 minutes and only honours the newest", async () => {
    await api("POST", "/api/auth/email/start", { body: { email: ownerEmail() } });
    const first = codeSentTo(ownerEmail())!;
    await api("POST", "/api/auth/email/start", { body: { email: ownerEmail() } });
    const second = codeSentTo(ownerEmail())!;
    if (first !== second) {
      expect((await api("POST", "/api/auth/email/verify", { body: { email: ownerEmail(), code: first } })).status).toBe(400);
    }
    setNow("2026-12-17T07:11:00Z");
    expect((await api("POST", "/api/auth/email/verify", { body: { email: ownerEmail(), code: second } })).status).toBe(400);
  });

  it("sends at most 3 codes per 15 minutes", async () => {
    for (let i = 0; i < 5; i++) await api("POST", "/api/auth/email/start", { body: { email: ownerEmail() } });
    expect(outbox.filter((m) => m.to === ownerEmail())).toHaveLength(3);
    setNow("2026-12-17T07:16:00Z");
    await api("POST", "/api/auth/email/start", { body: { email: ownerEmail() } });
    expect(outbox.filter((m) => m.to === ownerEmail())).toHaveLength(4);
  });

  it("validates input", async () => {
    expect((await api("POST", "/api/auth/email/start", { body: { email: "nope" } })).status).toBe(400);
    expect((await api("POST", "/api/auth/email/verify", { body: { email: ownerEmail(), code: "12ab" } })).status).toBe(400);
  });
});

describe("pairing a device", () => {
  it("signs a second device in as the same person, once", async () => {
    const pair = await api("POST", "/api/auth/pair", { token: f.memberToken });
    expect(pair.status).toBe(200);
    expect(pair.body.expiresAt).toBe("2026-12-17T07:10:00.000Z");

    const typed = pair.body.code.toLowerCase().replace("-", " ");
    const res = await api("POST", "/api/auth/redeem", { body: { code: typed, deviceLabel: "Pixel" } });
    expect(res.status).toBe(200);
    expect((await api("GET", "/api/me", { token: res.body.token })).body.user.id).toBe(f.memberId);
    expect((await api("POST", "/api/auth/redeem", { body: { code: pair.body.code } })).status).toBe(400);
  });

  it("expires after 10 minutes, and a new code replaces the old", async () => {
    const a = (await api("POST", "/api/auth/pair", { token: f.ownerToken })).body.code;
    const b = (await api("POST", "/api/auth/pair", { token: f.ownerToken })).body.code;
    expect((await api("POST", "/api/auth/redeem", { body: { code: a } })).status).toBe(400);
    setNow("2026-12-17T07:10:01Z");
    expect((await api("POST", "/api/auth/redeem", { body: { code: b } })).status).toBe(400);
  });

  it("needs a signed-in caller", async () => {
    expect((await api("POST", "/api/auth/pair")).status).toBe(401);
  });
});

describe("invites", () => {
  it("lets the owner sign in another member's new phone", async () => {
    const inv = await api("POST", "/api/invites", { token: f.ownerToken, body: { userId: f.memberId } });
    expect(inv.status).toBe(201);
    expect(inv.body.link).toBe(`http://localhost/connect?code=${inv.body.code}`);
    expect(inv.body.emailed).toBe(true);
    expect(outbox.find((m) => m.to === memberEmail())!.text).toContain(inv.body.code);

    const res = await api("POST", "/api/auth/redeem", { body: { code: inv.body.code } });
    expect((await api("GET", "/api/me", { token: res.body.token })).body.user.id).toBe(f.memberId);
  });

  it("still works when the email can't be delivered", async () => {
    mail.failFor.add(memberEmail());
    const inv = await api("POST", "/api/invites", { token: f.ownerToken, body: { userId: f.memberId } });
    expect(inv.body.emailed).toBe(false);
    expect((await api("POST", "/api/auth/redeem", { body: { code: inv.body.code } })).status).toBe(200);
  });

  it("lasts 7 days", async () => {
    const inv = await api("POST", "/api/invites", { token: f.ownerToken, body: { userId: f.memberId } });
    expect(inv.body.expiresAt).toBe("2026-12-24T07:00:00.000Z");
    setNow("2026-12-24T07:00:01Z");
    expect((await api("POST", "/api/auth/redeem", { body: { code: inv.body.code } })).status).toBe(400);
  });

  it("lets the owner add a new person to the household", async () => {
    const email = `new-${f.householdId.slice(0, 8)}@example.com`;
    const inv = await api("POST", "/api/invites", { token: f.ownerToken, body: { email, displayName: "Nani" } });
    expect(inv.status).toBe(201);
    expect(inv.body.member).toMatchObject({ email, displayName: "Nani" });
    const members = (await api("GET", "/api/me", { token: f.ownerToken })).body.household.members;
    expect(members.map((m: any) => m.email)).toContain(email);

    const res = await api("POST", "/api/auth/redeem", { body: { code: inv.body.code } });
    const me = await api("GET", "/api/me", { token: res.body.token });
    expect(me.body.user).toMatchObject({ email, role: "member" });
    expect(me.body.household.id).toBe(f.householdId);
  });

  it("only lets the owner add people, and never steals someone from another household", async () => {
    const email = `x-${f.householdId.slice(0, 8)}@example.com`;
    expect((await api("POST", "/api/invites", { token: f.memberToken, body: { email, displayName: "X" } })).status).toBe(403);
    // A member must never get a code that signs in as the owner.
    expect((await api("POST", "/api/invites", { token: f.memberToken, body: { userId: f.ownerId } })).status).toBe(403);

    const other = await createFixture();
    const otherOwner = `owner-${other.householdId.slice(0, 8)}@example.com`;
    const res = await api("POST", "/api/invites", { token: f.ownerToken, body: { email: otherOwner, displayName: "Y" } });
    expect(res.status).toBe(409);
    expect((await api("POST", "/api/invites", { token: f.ownerToken, body: { userId: other.ownerId } })).status).toBe(404);
  });
});

describe("devices", () => {
  it("lists your devices, marks this one, and signs others out", async () => {
    const pair = await api("POST", "/api/auth/pair", { token: f.ownerToken });
    const second = (await api("POST", "/api/auth/redeem", { body: { code: pair.body.code, deviceLabel: "Web browser" } })).body.token;

    const list = await api("GET", "/api/auth/devices", { token: f.ownerToken });
    expect(list.body.devices).toHaveLength(2);
    const web = list.body.devices.find((d: any) => d.label === "Web browser");
    expect(web.current).toBe(false);
    expect(list.body.devices.find((d: any) => d.current)).toBeTruthy();

    // Someone else can't remove it.
    expect((await api("DELETE", `/api/auth/devices/${web.id}`, { token: f.memberToken })).status).toBe(404);
    expect((await api("DELETE", `/api/auth/devices/${web.id}`, { token: f.ownerToken })).status).toBe(204);
    expect((await api("GET", "/api/me", { token: second })).status).toBe(401);
  });

  it("signs this device out", async () => {
    expect((await api("POST", "/api/auth/sign-out", { token: f.memberToken })).status).toBe(204);
    expect((await api("GET", "/api/me", { token: f.memberToken })).status).toBe(401);
    expect((await api("GET", "/api/me", { token: f.ownerToken })).status).toBe(200);
  });
});

describe("sign-in code cleanup", () => {
  it("keeps the table small", async () => {
    await api("POST", "/api/auth/pair", { token: f.ownerToken });
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM sign_in_codes WHERE user_id = ?").bind(f.ownerId).first();
    expect(n).toEqual({ n: 1 });
  });
});

describe("rate limit", () => {
  it("throttles the public sign-in endpoints per IP", async () => {
    const { createApp } = await import("../src/app");
    const app = createApp();
    const ip = `198.51.100.${Math.floor(Math.random() * 200)}`;
    const statuses: number[] = [];
    for (let i = 0; i < 12; i++) {
      const res = await app.request(
        "/api/auth/redeem",
        { method: "POST", headers: { "Content-Type": "application/json", "CF-Connecting-IP": ip }, body: JSON.stringify({ code: "AAAA-AAAA" }) },
        env,
      );
      statuses.push(res.status);
    }
    expect(statuses.slice(0, 10).every((s) => s === 400)).toBe(true);
    expect(statuses.at(-1)).toBe(429);
  });
});
