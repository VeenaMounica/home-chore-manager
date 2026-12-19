import { Hono, type Context } from "hono";
import { loadDigest, sendToRecipients } from "../digest/run";
import { resendSender, type Sender } from "../digest/send";
import type { AppEnv } from "../env";
import { ApiError, notFound } from "../lib/errors";

/** `sender` is injectable for tests. */
export function digestRoutes(sender?: Sender) {
  const digest = new Hono<AppEnv>();

  async function build(c: Context<AppEnv>) {
    const { householdId } = c.get("auth");
    const h = await c.env.DB.prepare("SELECT id, name FROM households WHERE id = ?")
      .bind(householdId)
      .first<{ id: string; name: string }>();
    if (!h) throw notFound("Household");
    return loadDigest(c.env.DB, h, c.get("today"));
  }

  /** Today's digest as it would be sent, without sending it. `email: null` means nothing is due. */
  digest.post("/digest/preview", async (c) => c.json({ today: c.get("today"), email: await build(c) }));

  /**
   * Sends today's digest to the caller only, right now. Doesn't touch digest_log,
   * so the real morning send still happens.
   */
  digest.post("/digest/test", async (c) => {
    const email = await build(c);
    if (!email) throw new ApiError(409, "nothing_due", "Nothing is due today, so there's no digest to send.");
    const send = sender ?? (c.env.RESEND_API_KEY ? resendSender(c.env.RESEND_API_KEY) : null);
    if (!send) throw new ApiError(503, "email_not_configured", "RESEND_API_KEY is not set on the Worker.");

    const { userId, email: to } = c.get("auth");
    const result = await sendToRecipients(send, c.env.MAIL_FROM, email, [{ userId, email: to }], `test:${crypto.randomUUID()}`);
    if (result.sent === 0) throw new ApiError(502, "send_failed", result.errors.join("; "));
    return c.json({ sentTo: to, id: result.ids[0], subject: email.subject });
  });

  return digest;
}
