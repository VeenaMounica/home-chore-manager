import { Hono, type Context } from "hono";
import { expoPusher, type Pusher } from "../digest/push";
import { renderPush } from "../digest/render";
import { loadDigest, loadDueChores, loadWeekly, pushTargets, sendPushes, sendToRecipients } from "../digest/run";
import { resendSender } from "../digest/send";
import type { AppEnv, AppOptions } from "../env";
import { ApiError, notFound } from "../lib/errors";

type Kind = "daily" | "weekly";

/** `sender` and `pusher` are injectable for tests. */
export function digestRoutes(options: Pick<AppOptions, "sender" | "pusher"> = {}) {
  const digest = new Hono<AppEnv>();

  const kindOf = (c: Context<AppEnv>): Kind => {
    const k = c.req.query("kind") ?? "daily";
    if (k !== "daily" && k !== "weekly") throw new ApiError(400, "invalid_kind", "kind must be daily or weekly");
    return k;
  };

  async function build(c: Context<AppEnv>, kind: Kind) {
    const { householdId } = c.get("auth");
    const h = await c.env.DB.prepare("SELECT id, name FROM households WHERE id = ?")
      .bind(householdId)
      .first<{ id: string; name: string }>();
    if (!h) throw notFound("Household");
    return kind === "daily" ? loadDigest(c.env.DB, h, c.get("today")) : loadWeekly(c.env.DB, h, c.get("today"));
  }

  /** Today's email as it would be sent (`?kind=weekly` for the recap), without sending it. `email: null` means none. */
  digest.post("/digest/preview", async (c) => {
    const kind = kindOf(c);
    return c.json({ today: c.get("today"), kind, email: await build(c, kind) });
  });

  /**
   * Sends today's email (`?kind=weekly` for the recap) to the caller only, right now.
   * Doesn't touch digest_log, so the real scheduled send still happens.
   */
  digest.post("/digest/test", async (c) => {
    const kind = kindOf(c);
    const email = await build(c, kind);
    if (!email) throw new ApiError(409, "nothing_due", "There's nothing to put in this email today.");
    const send = options.sender ?? (c.env.RESEND_API_KEY ? resendSender(c.env.RESEND_API_KEY) : null);
    if (!send) throw new ApiError(503, "email_not_configured", "RESEND_API_KEY is not set on the Worker.");

    const { userId, email: to } = c.get("auth");
    const result = await sendToRecipients(send, c.env.MAIL_FROM, email, [{ userId, email: to }], `test:${crypto.randomUUID()}`);
    if (result.sent === 0) throw new ApiError(502, "send_failed", result.errors.join("; "));
    return c.json({ sentTo: to, id: result.ids[0], subject: email.subject });
  });

  /** Sends the morning push to the caller's own devices now. Works even when nothing is due. */
  digest.post("/push/test", async (c) => {
    const { householdId, userId } = c.get("auth");
    const tokens = await pushTargets(c.env.DB, householdId, userId);
    if (tokens.length === 0) throw new ApiError(409, "no_devices", "Turn on notifications in the app first.");
    const today = c.get("today");
    const content = renderPush(await loadDueChores(c.env.DB, householdId, today), today) ?? {
      title: "HomeChore notifications are on",
      body: "Nothing is due today. You'll get a note here on mornings when something is.",
    };
    const push: Pusher = options.pusher ?? expoPusher();
    const result = await sendPushes(c.env.DB, push, tokens, { ...content, data: { url: "/" } }, new Date());
    if (result.sent === 0) throw new ApiError(502, "send_failed", result.errors.join("; "));
    return c.json({ devices: result.sent, title: content.title });
  });

  return digest;
}
