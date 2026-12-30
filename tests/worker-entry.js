// Test entry used only by local Wrangler. Neither destinations nor tokens are user-supplied.
import { Fleet as Base } from "../monitor-worker/index.js";
export { default } from "../monitor-worker/index.js";
export class Fleet extends Base {
  constructor(ctx, env) {
    super(ctx, {
      ...env,
      TELEGRAM_KEY: "lab",
      TELEGRAM_CHAT: "lab",
      WEBHOOK: "https://lab.invalid/alert",
    });
    this.monitor.transport = async (channel, address, payload, id) => {
      const r = await fetch(
        "http://127.0.0.1:19819/" +
          (channel === "telegram" ? "telegram" : "alert"),
        {
          method: "POST",
          headers: { "Idempotency-Key": id },
          body: JSON.stringify(payload),
          redirect: "manual",
          signal: AbortSignal.timeout(3000),
        },
      );
      return channel === "telegram" && r.ok && (await r.json()).ok !== true
        ? 502
        : r.status;
    };
  }
}
