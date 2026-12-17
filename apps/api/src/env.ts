import type { LocalDate } from "@homechore/core";

export interface Bindings {
  DB: D1Database;
}

/** Who is calling, resolved from the bearer token. */
export interface AuthContext {
  userId: string;
  email: string;
  displayName: string | null;
  householdId: string;
  role: "owner" | "member";
  timezone: string;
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
}
