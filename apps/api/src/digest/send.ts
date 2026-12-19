/** Sends one email through Resend's REST API. */
export interface OutgoingEmail {
  from: string;
  to: string;
  subject: string;
  html: string;
  text: string;
  /** Resend ignores repeats of the same key for 24 h, a second guard against double-sends. */
  idempotencyKey: string;
}

export type SendResult = { ok: true; id: string } | { ok: false; error: string };
export type Sender = (email: OutgoingEmail) => Promise<SendResult>;

export function resendSender(apiKey: string, fetchImpl: typeof fetch = fetch): Sender {
  return async (email) => {
    try {
      const res = await fetchImpl("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${apiKey}`,
          "Content-Type": "application/json",
          "Idempotency-Key": email.idempotencyKey,
        },
        body: JSON.stringify({ from: email.from, to: [email.to], subject: email.subject, html: email.html, text: email.text }),
      });
      const body = (await res.json().catch(() => ({}))) as { id?: string; message?: string; name?: string };
      if (!res.ok || !body.id) {
        return { ok: false, error: `Resend ${res.status}: ${body.message ?? body.name ?? "unknown error"}` };
      }
      return { ok: true, id: body.id };
    } catch (err) {
      return { ok: false, error: `Resend request failed: ${err instanceof Error ? err.message : String(err)}` };
    }
  };
}
