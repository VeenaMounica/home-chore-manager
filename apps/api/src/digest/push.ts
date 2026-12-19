/** Sends push notifications through Expo's push service (which relays to FCM / APNs). */
export interface PushMessage {
  to: string;
  title: string;
  body: string;
  /** Opened by the app on tap. */
  data?: Record<string, unknown>;
}

export type PushTicket = { ok: true; id: string } | { ok: false; error: string; unregistered: boolean };
/** Returns one ticket per message, in order. */
export type Pusher = (messages: PushMessage[]) => Promise<PushTicket[]>;

/** Android notification channel the app creates; must match `ANDROID_CHANNEL_ID` in the app. */
export const ANDROID_CHANNEL_ID = "digest";
const EXPO_PUSH_URL = "https://exp.host/--/api/v2/push/send";
const CHUNK = 100; // Expo's per-request limit

export const isExpoPushToken = (t: string) => /^Expo(nent)?PushToken\[[^\]]+\]$/.test(t);

export function expoPusher(fetchImpl: typeof fetch = fetch, accessToken?: string): Pusher {
  return async (messages) => {
    const tickets: PushTicket[] = [];
    for (let i = 0; i < messages.length; i += CHUNK) {
      const chunk = messages.slice(i, i + CHUNK);
      try {
        const res = await fetchImpl(EXPO_PUSH_URL, {
          method: "POST",
          headers: {
            Accept: "application/json",
            "Content-Type": "application/json",
            ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}),
          },
          body: JSON.stringify(
            chunk.map((m) => ({ ...m, sound: "default", channelId: ANDROID_CHANNEL_ID, priority: "default" })),
          ),
        });
        const body = (await res.json().catch(() => ({}))) as {
          data?: { status: "ok" | "error"; id?: string; message?: string; details?: { error?: string } }[];
          errors?: { message?: string }[];
        };
        if (!res.ok || !Array.isArray(body.data)) {
          const error = `Expo ${res.status}: ${body.errors?.[0]?.message ?? "unexpected response"}`;
          tickets.push(...chunk.map(() => ({ ok: false as const, error, unregistered: false })));
          continue;
        }
        for (const t of body.data) {
          tickets.push(
            t.status === "ok"
              ? { ok: true, id: t.id ?? "" }
              : {
                  ok: false,
                  error: t.details?.error ?? t.message ?? "push error",
                  unregistered: t.details?.error === "DeviceNotRegistered",
                },
          );
        }
      } catch (err) {
        const error = `Expo request failed: ${err instanceof Error ? err.message : String(err)}`;
        tickets.push(...chunk.map(() => ({ ok: false as const, error, unregistered: false })));
      }
    }
    return tickets;
  };
}
