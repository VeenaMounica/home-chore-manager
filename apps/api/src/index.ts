import { createApp } from "./app";
import { runDigests } from "./digest/run";
import type { Bindings } from "./env";

const app = createApp();

export default {
  fetch: app.fetch,
  /** Hourly cron ("0 * * * *", UTC): morning email, morning push and weekly recap, each once per local day. */
  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      runDigests(env, new Date(controller.scheduledTime)).then((outcomes) => {
        for (const o of outcomes) if (o.result !== "not_due" && o.result !== "already_handled") console.log("digest", JSON.stringify(o));
      }),
    );
  },
} satisfies ExportedHandler<Bindings>;
