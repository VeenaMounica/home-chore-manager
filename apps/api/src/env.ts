import type { LocalDate } from "@homechore/core";
import type { Pusher } from "./digest/push";
import type { Sender } from "./digest/send";

export interface Bindings {
  DB: D1Database;
  /** Secret: `wrangler secret put RESEND_API_KEY`. Without it no email is sent. */
  RESEND_API_KEY?: string;
  /** Sender, e.g. "HomeChore <onboarding@resend.dev>" until a domain is verified. */
  MAIL_FROM: string;
  /** Per-IP limit for the public sign-in endpoints (Workers rate limiting binding). Optional in dev. */
  AUTH_LIMITER?: { limit(opts: { key: string }): Promise<{ success: boolean }> };
}

/** Who is calling, resolved from the bearer token. */
export interface AuthContext {
  userId: string;
  email: string;
  displayName: string | null;
  householdId: string;
  role: "owner" | "member";
  timezone: string;
  /** Hash of the token used for this request ("this device"). */
  tokenHash: string;
}

export interface AppEnv {
  Bindings: Bindings;
  Variables: {
    auth: AuthContext;
    /** Today's date in the household's timezone. */
    today: LocalDate;
  };
}

export interface AppOptions {
  /** Clock override for tests. */
  now?: () => Date;
  /** Email sender override for tests. */
  sender?: Sender;
  /** Push sender override for tests. */
  pusher?: Pusher;
}
