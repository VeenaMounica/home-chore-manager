import * as Device from "expo-device";
import { Platform } from "react-native";

/** How this device shows up in "Your devices", e.g. "Pixel 8" or "Web browser". */
export function deviceLabel(): string {
  if (Platform.OS === "web") return "Web browser";
  return Device.modelName ?? (Platform.OS === "ios" ? "iPhone" : "Android phone");
}
