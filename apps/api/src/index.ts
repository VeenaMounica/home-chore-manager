import { createApp } from "./app";
import type { Bindings } from "./env";

const app = createApp();

export default {
  fetch: app.fetch,
  // M5 adds scheduled(): the hourly cron that sends the morning digest.
} satisfies ExportedHandler<Bindings>;
