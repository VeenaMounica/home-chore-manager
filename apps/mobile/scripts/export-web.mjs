/**
 * Builds the web app into apps/mobile/dist, which the API Worker serves.
 * The web app talks to the same origin it's served from, so the API URL is
 * left blank here (overriding any EXPO_PUBLIC_API_URL in .env.local).
 */
import { spawnSync } from "node:child_process";

const res = spawnSync("npx", ["expo", "export", "--platform", "web", "--output-dir", "dist", "--clear"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, EXPO_PUBLIC_API_URL: "" },
});
process.exit(res.status ?? 1);
