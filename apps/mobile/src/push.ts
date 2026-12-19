/**
 * Morning push on this phone: permission, Android channel, Expo push token, and
 * registering it with the API. The server decides when to send; the phone only
 * says "send here".
 */
import Constants from "expo-constants";
import * as Device from "expo-device";
import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { apiRequest, type Session } from "./api/client";
import { storage } from "./lib/storage";

/** Must match ANDROID_CHANNEL_ID on the server. */
export const ANDROID_CHANNEL_ID = "digest";
const KEY = "homechore.pushToken";

/** Push only works in a real build on a real phone. */
export const pushSupported = Platform.OS !== "web" && Device.isDevice;

// Show a banner when a push arrives while the app is open.
if (Platform.OS !== "web") {
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

export const storedPushToken = () => storage.get(KEY);

export class PushSetupError extends Error {}

/** Asks for permission and registers this phone. Returns the token. */
export async function enablePush(session: Session): Promise<string> {
  if (!pushSupported) throw new PushSetupError("Notifications need the app on a phone.");

  if (Platform.OS === "android") {
    await Notifications.setNotificationChannelAsync(ANDROID_CHANNEL_ID, {
      name: "Morning reminder",
      importance: Notifications.AndroidImportance.DEFAULT,
      lightColor: "#CDB27A",
    });
  }

  let { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") ({ status } = await Notifications.requestPermissionsAsync());
  if (status !== "granted") throw new PushSetupError("Notifications are blocked. Allow them in Android settings for HomeChore.");

  const projectId: string | undefined = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  let token: string;
  try {
    token = (await Notifications.getExpoPushTokenAsync({ projectId })).data;
  } catch (err) {
    // Typically: this build has no Firebase config (google-services.json).
    throw new PushSetupError(`This build can't receive notifications yet (${err instanceof Error ? err.message : String(err)}).`);
  }

  await apiRequest(session, "POST", "/api/push-tokens", { token, platform: Platform.OS === "ios" ? "ios" : "android" });
  await storage.set(KEY, token);
  return token;
}

/** Unregisters this phone. Best effort on the server side: the local flag is always cleared. */
export async function disablePush(session: Session | null | undefined): Promise<void> {
  const token = await storage.get(KEY);
  if (token && session) {
    await apiRequest(session, "DELETE", "/api/push-tokens", { token }).catch(() => undefined);
  }
  await storage.remove(KEY);
}

/**
 * Re-sends the stored token on launch. Tokens can rotate, and the server forgets
 * tokens Expo reports as gone, so this keeps the registration fresh.
 */
export async function refreshPush(session: Session): Promise<void> {
  if (!pushSupported || !(await storage.get(KEY))) return;
  const { status } = await Notifications.getPermissionsAsync();
  if (status !== "granted") return;
  await enablePush(session).catch(() => undefined);
}
