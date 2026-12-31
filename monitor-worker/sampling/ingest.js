import { remember, snapshot } from "./snapshot.js";
import { enrich } from "./resources.js";
import { collect, decide, sources } from "./checkpoint.js";
import { windowFor } from "./metrics.js";
import { core, time } from "../runtime/clock.js";
export class Ingest {
  constructor({ state, live, env, step }) {
    this.state = state;
    this.live = live;
    this.env = env;
    this.step = step;
  }
  async sample(v, digest) {
    const { host } = v,
      cfg = await this.state.host(host, true),
      at = time();
    if (!cfg || !core.same_digest(cfg.digest, digest)) return { error: 401 };
    if (v.seq <= cfg.seq || Math.abs(at - v.at) > 120) return { error: 409 };
    const samples = enrich(v.samples, cfg.rules || {});
    if (!sources(cfg, samples, at)) return { error: 400 };
    const rules = cfg.rules || {},
      size = await this.state.fleetSize();
    const total = Number(this.env.DO_WRITE_BUDGET || 100000);
    const stats = (cfg.stats ??= {});
    const day = Math.floor(at / 86400);
    if (stats.day !== day) {
      stats.day = day;
      stats.today = 0;
    }
    if (
      stats.today >=
        Math.max(1, Math.floor((total * 0.67) / Math.max(size, 1))) &&
      at - cfg.last < 60
    )
      return { error: 429 };
    const desired = windowFor(v.at, await this.state.settings(), this.step);
    // An already open window retains its original width across configuration changes.
    const window = Object.values(cfg.frames).find(
      (f) => f.at <= v.at && v.at < f.at + f.step,
    );
    const step =
      window?.step ??
      core.metric_step(desired, size, Number(this.env.WRITE_BUDGET || 100000));
    const fleet = samples.some(
      (s) =>
        s.source !== "host" &&
        !s.source.startsWith("resource-") &&
        !s.source.startsWith("svc-"),
    )
      ? Array.from((await this.state.hosts()).values())
      : [];
    const { events, quality, related } = decide(
      host,
      cfg,
      fleet,
      [...samples, { source: "offline", ok: true }],
      at,
    );
    collect(
      cfg,
      samples,
      quality,
      window?.at ?? core.bucket(v.at, step),
      step,
      v.at,
    );
    const viewers = this.live.audience(host, at);
    const dashboards = this.live.dashboards(host, cfg.generation ?? 0, at);
    remember(cfg, samples, at);
    cfg.last = at;
    cfg.seq = v.seq;
    stats.today++;
    stats.samples = (stats.samples || 0) + 1;
    stats.messages = (stats.messages || 0) + viewers.count + dashboards.count;
    stats.eventCount = (stats.eventCount || 0) + events.length;
    if (
      (await this.state.saveSample(host, cfg, stats, events, related)) === false
    )
      return { error: 503 };
    viewers.send({ ...v, samples });
    if (dashboards.count) dashboards.send({ id: host, ...snapshot(cfg, at) });
    const goal = viewers.count ? rules.fast || 2 : rules.idle || 60;
    return {
      interval: core.sample_interval(stats.today, at, goal, size, total),
      targets: cfg.probes || [],
      events: events.length > 0,
    };
  }
}
