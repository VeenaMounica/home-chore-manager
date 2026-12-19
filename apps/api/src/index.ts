import { createApp } from "./app";
import { runDailyDigests } from "./digest/run";
import type { Bindings } from "./env";

const app = createApp();

export default {
  fetch: app.fetch,
  /** Hourly cron ("0 * * * *", UTC): sends each household's morning digest once its local hour arrives. */
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      runDailyDigests(env, new Date(controller.scheduledTime)).then((outcomes) => {
        for (const o of outcomes) if (o.result !== "not_due" && o.result !== "already_handled") console.log("digest", JSON.stringify(o));
      }),
    );
  },
} satisfies ExportedHandler<Bindings>;
