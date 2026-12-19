/// <reference types="node" />
import { existsSync } from "node:fs";
import type { ConfigContext, ExpoConfig } from "expo/config";

/**
 * Extends app.json with the Firebase config push needs on Android.
 * On EAS it comes from the GOOGLE_SERVICES_JSON file variable; locally from a
 * git-ignored ./google-services.json if present. Without it the app still
 * builds, but push can't be turned on.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const googleServicesFile =
    process.env.GOOGLE_SERVICES_JSON ?? (existsSync("./google-services.json") ? "./google-services.json" : undefined);
  return {
    ...config,
    name: config.name ?? "HomeChore",
    slug: config.slug ?? "homechore",
    android: { ...config.android, ...(googleServicesFile ? { googleServicesFile } : {}) },
  };
};
