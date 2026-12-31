import { snapshot } from "./snapshot.js";
import { estimate } from "./resources.js";
import { windowFor } from "./metrics.js";
import { core, time } from "../runtime/clock.js";
export class FleetSettings {
  constructor({ env, state, live, step }) {
    this.env = env;
    this.state = state;
    this.live = live;
    this.step = step;
  }
  async configure(changes) {
    const revoked = await this.state.configure(
      changes,
      time(),
      Math.min(100, Math.max(1, Number(this.env.HOST_LIMIT) || 100)),
    );
    if (!revoked) return false;
    for (const h of revoked) this.live.revoke(h);
    return true;
  }
  async settings({ window, retention, revision = 0 }) {
    const at = time(),
      before = await this.state.settings();
    if (before?.revision && before.revision >= revision) return before;
    const settings = {
      window,
      retention,
      revision,
      previous: windowFor(at, before, this.step),
      effective: core.bucket(at, 3600) + 3600,
    };
    await this.state.saveSettings(settings);
    return settings;
  }

  async snapshot(epochs) {
    const now = time(),
      configs = await this.state.hosts();
    const out = [];
    for (const [host, generation] of Object.entries(epochs)) {
      const cfg = configs.get("host:" + host);
      if (cfg && generation === (cfg.generation ?? 0))
        out.push({ id: host, ...snapshot(cfg, now) });
    }
    return out;
  }
  async usage(host, global, generation) {
    const settings = await this.state.settings(),
      step = windowFor(time(), settings, this.step);
    const active = global
      ? Array.from((await this.state.hosts()).values())
      : [await this.state.host(host)].filter(Boolean);
    if (
      generation != null &&
      !active.some((c) => c.host === host && (c.generation ?? 0) === generation)
    )
      return null;
    const status = estimate(active, step, {
      ...this.env,
      RETENTION_DAYS: settings?.retention || this.env.RETENTION_DAYS,
    });
    const extra = {};
    if (global) {
      for (const k of ["samples", "messages", "dropped", "eventCount"])
        extra[k] = active.reduce((sum, c) => sum + (c.stats?.[k] || 0), 0);
      extra.backlog = await this.state.queueSize();
      extra.health = await this.state.health();
      extra.archive = await this.state.archiveRetry();
      extra.effectiveWindow = core.metric_step(
        step,
        active.length,
        Number(this.env.WRITE_BUDGET || 100000),
      );
      if (
        extra.backlog >= 1600 ||
        extra.dropped ||
        extra.health?.degraded ||
        extra.archive?.retry
      )
        status.level = "critical";
    }
    return {
      time: time(),
      window: step,
      settings,
      ...status,
      viewers: this.live.count(global ? undefined : host),
      ...extra,
    };
  }
}
