import { useQueryClient } from "@tanstack/react-query";
import { Platform } from "react-native";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { apiRequest, normalizeBaseUrl, type Session } from "./api/client";
import type { MeResponse } from "./api/types";
import { storage } from "./lib/storage";
import { disablePush } from "./push";

const KEY = "homechore.session";

interface SessionContextValue {
  /** `undefined` while loading from storage, `null` when not connected. */
  session: Session | null | undefined;
  /** Validates the token against the server before saving it. */
  connect: (baseUrl: string, token: string) => Promise<MeResponse>;
  disconnect: () => Promise<void>;
  /** Stops push, forgets the token on the server, then disconnects. */
  signOut: () => Promise<void>;
}

const SessionContext = createContext<SessionContextValue | null>(null);

/** The API to use. The web build is served by the API itself, so it defaults to its own origin. */
export const DEFAULT_API_URL =
  process.env.EXPO_PUBLIC_API_URL || (Platform.OS === "web" ? (globalThis.location?.origin ?? "") : "");

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null | undefined>(undefined);
  const queryClient = useQueryClient();

  useEffect(() => {
    storage
      .get(KEY)
      .then((raw) => setSession(raw ? (JSON.parse(raw) as Session) : null))
      .catch(() => setSession(null));
  }, []);

  const connect = useCallback(async (baseUrl: string, token: string) => {
    const next: Session = { baseUrl: normalizeBaseUrl(baseUrl), token: token.trim() };
    const me = await apiRequest<MeResponse>(next, "GET", "/api/me");
    await storage.set(KEY, JSON.stringify(next));
    queryClient.clear();
    queryClient.setQueryData(["me"], me);
    setSession(next);
    return me;
  }, [queryClient]);

  const disconnect = useCallback(async () => {
    await storage.remove(KEY);
    queryClient.clear();
    setSession(null);
  }, [queryClient]);

  const signOut = useCallback(async () => {
    if (session) {
      await disablePush(session);
      await apiRequest(session, "POST", "/api/auth/sign-out").catch(() => undefined);
    }
    await disconnect();
  }, [session, disconnect]);

  const value = useMemo(() => ({ session, connect, disconnect, signOut }), [session, connect, disconnect, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession() {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession must be used inside SessionProvider");
  return ctx;
}
