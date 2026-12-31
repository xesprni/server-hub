import { ioRates } from "./gauges.js";
import { bucket } from "./metrics.js";
import { core, time } from "../runtime/clock.js";
const snapshot = (c) => ({
  host: c.host,
  region: c.region,
  last: c.last,
  rules: c.rules,
  failures: c.failures || {},
  probes: c.probes,
  sources: c.sources,
});
export function decide(host, cfg, peers, points, at) {
  const input = {
    host,
    at,
    cfg: { ...snapshot(cfg), rules: cfg.rules },
    peers: peers.map(snapshot),
    points,
  };
  const out = core.evaluate(JSON.stringify(input));
  if (!out) throw Error("invalid observation");
  const { failures, events, quality, cleared } = JSON.parse(out);
  const related = new Map();
  for (const { host: id, marker } of cleared) {
    const owner = peers.find((c) => c.host === id);
    if (!owner?.failures?.[marker]) throw Error("stale observation");
    delete owner.failures[marker];
    related.set(id, owner);
  }
  cfg.failures = failures;
  return {
    events: events.map(({ owner, ...e }) => {
      const target = owner ? related.get(owner) : cfg;
      return {
        ...e,
        host: target.host,
        id: crypto.randomUUID(),
        generation: target.generation,
      };
    }),
    related,
    quality,
  };
}
export function collect(cfg, samples, quality, at, step, observedAt) {
  const frame = (cfg.frames[at] ??= {
    host: cfg.host,
    generation: cfg.generation,
    step,
    at,
    values: {},
  });
  for (const [i, s] of samples.entries()) {
    if (quality[i] === -1) continue;
    const b = bucket(
      frame.values[s.source],
      cfg.host,
      s,
      at,
      step,
      quality[i] === 1,
    );
    if (s.source === "host" && Number.isSafeInteger(observedAt))
      ioRates(cfg, b, s.detail?.disk, observedAt);
    // Keep the checkpoint small even for maliciously verbose diagnostic objects.
    if (JSON.stringify(b.detail).length > 1024) b.detail = { truncated: true };
    frame.values[s.source] = b;
  }
  const times = Object.keys(cfg.frames).sort((a, b) => Number(a) - Number(b));
  let n = JSON.stringify(cfg.frames).length;
  while (times.length > 24 || (n > 240000 && times.length > 1)) {
    const k = times.shift();
    n -= JSON.stringify(cfg.frames[k]).length;
    delete cfg.frames[k];
    cfg.stats.dropped = (cfg.stats.dropped || 0) + 1;
  }
}
export function sources(cfg, samples, now = time()) {
  cfg.seen ??= {};
  const keep = new Set(["host", ...(cfg.probes || [])]);
  for (const k of Object.keys(cfg.seen)) {
    if (now - cfg.seen[k] > 3600 && !keep.has(k)) {
      delete cfg.seen[k];
      delete cfg.failures[k];
      delete cfg.failures["interrupted:" + k];
    }
  }
  for (const s of samples) cfg.seen[s.source] = now;
  cfg.sources = Object.keys(cfg.seen);
  return cfg.sources.length <= 96;
}
