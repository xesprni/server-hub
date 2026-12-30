// Test entry used only by local Wrangler. Neither destinations nor tokens are user-supplied.
import { Fleet as Base } from "../monitor-worker/index.js";
export { default } from "../monitor-worker/index.js";
class Receiver extends Base {
  constructor(ctx, env) {
    super(ctx, {
      ...env,
      TELEGRAM_KEY: "lab",
      TELEGRAM_CHAT: "lab",
      WEBHOOK: "https://lab.invalid/alert",
      RECIPIENTS: JSON.stringify({
        oncall: { webhook: "https://lab.invalid/oncall", chat: "ops" },
      }),
    });
    const store = this.monitor.state;
    const write = store.saveSample.bind(store);
    store.saveSample = async (host, cfg, ...args) => {
      if (host.startsWith("savefault") && cfg.seq === 1)
        throw Error("simulated write failure");
      return write(host, cfg, ...args);
    };
    this.monitor.transport = async (channel, address, payload, id) => {
      const alias =
        channel === "telegram"
          ? payload.chat_id === "ops"
          : address.endsWith("/oncall");
      const r = await fetch(
        "http://127.0.0.1:19819/" +
          (channel === "telegram" ? "telegram" : "alert"),
        {
          method: "POST",
          headers: {
            "Idempotency-Key": id,
            "X-Lab-Recipient": alias ? "oncall" : "default",
          },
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

import { faultHarness } from "./worker-harness.js";
export class Fleet extends faultHarness(Receiver) {}
