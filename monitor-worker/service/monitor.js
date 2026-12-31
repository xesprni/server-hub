import { remember, snapshot } from "../domain/snapshot.js";
import { renewal } from "../domain/expiry.js";
import { enrich, estimate } from "../domain/resources.js";
import { collect, decide, sources } from "../domain/checkpoint.js";
import { core, time, windowFor } from "../domain/metrics.js";
import { History } from "../repository/history.js";
import { Live } from "../integration/live.js";
import { State } from "../repository/state.js";
import { maintenance } from "./maintenance.js";
import { runQueue } from "./delivery.js";
export class Monitor {
  constructor(ctx, env) {
    this.env = env;
    this.live = new Live(ctx);
    this.state = new State(ctx);
    this.history = new History(env);
    this.step = Number(env.WINDOW || 300);
    if (!Number.isInteger(this.step) || this.step < 60 || 3600 % this.step)
      throw Error("invalid window");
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
  async invalidate(events) {
    await this.state.invalidate(events);
    this.live.invalidate(events, time());
  }
  async issue(
    hash,
    {
      host,
      actor = "control",
      role,
      session,
      stamp = 0,
      expires,
      generation,
      epochs,
    },
  ) {
    const at = time(),
      t = {
        host,
        actor,
        role,
        session,
        stamp,
        until: at + 60,
        expires: Math.min(at + 900, expires ?? at + 900),
      };
    if (host === "!fleet") {
      t.epochs = epochs;
      if (!epochs || JSON.stringify(t).length > 1800) return false;
    } else {
      const cfg = await this.state.host(host);
      if (!cfg || (generation != null && (cfg.generation ?? 0) !== generation))
        return false;
      t.generation = cfg.generation ?? 0;
    }
    if (
      !Number.isSafeInteger(t.expires) ||
      t.expires <= at ||
      !Number.isSafeInteger(stamp) ||
      !(await this.state.authorized(t))
    )
      return false;
    await this.state.ticket(hash, t);
    return true;
  }
  async redeem(hash) {
    const t = await this.state.consume(hash);
    return t?.actor &&
      t.until >= time() &&
      t.expires > time() &&
      (t.epochs ||
        (Number.isSafeInteger(t.generation) &&
          t.generation === (await this.state.host(t.host))?.generation)) &&
      (await this.state.authorized(t))
      ? t
      : null;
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
  // An empty page is authoritative only for identities explicitly present in this snapshot.
  async epochs(hosts, expected, until) {
    const configs = await Promise.all(hosts.map((h) => this.state.host(h)));
    const matched = [],
      pending = [];
    for (const [i, h] of hosts.entries()) {
      const cfg = configs[i],
        generation = cfg?.generation ?? 0;
      if (expected && (!cfg || expected[h] !== generation)) continue;
      matched.push([h, generation]);
      if (
        until &&
        (Object.values(cfg?.frames ?? {}).some((f) => f.at < until) ||
          (cfg && !cfg.packed))
      )
        pending.push(h);
    }
    return { epochs: Object.fromEntries(matched), pending };
  }
  async historyFor(hosts, v) {
    const { epochs, pending } = await this.epochs(hosts, v.epochs, v.until);
    const rows = await this.history.history(Object.keys(epochs), v, epochs);
    return v.epochs ? { epochs, pending, rows } : rows;
  }
  async incidents(hosts, after, expected) {
    const { epochs } = await this.epochs(hosts, expected);
    if (after == null)
      return this.history.incidents(Object.keys(epochs), epochs);
    const page = await this.history.incremental(epochs, after);
    if (page.invalid?.length && !expected) throw Error("invalid feed identity");
    for (const host of page.invalid ?? []) delete epochs[host];
    delete page.invalid;
    return expected ? { ...page, epochs } : page;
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
  drain() {
    if (this.draining) {
      this.more = true;
      return this.draining;
    }
    this.draining = (async () => {
      let left = 4;
      try {
        do {
          this.more = false;
          await runQueue(this);
        } while (this.more && --left > 0);
      } finally {
        this.draining = null;
      }
    })();
    return this.draining;
  }
  async tick() {
    await this.state.schedule();
    const at = time(),
      hosts = await this.state.hosts(),
      all = Array.from(hosts.values());
    this.live.invalidate([], at);
    const frames = [];
    for (const [key, raw] of hosts) {
      const host = key.slice(5),
        cfg = raw.packed ? raw : await this.state.host(host, true);
      if (
        at - cfg.last > (cfg.rules?.offline || 180) &&
        !cfg.failures?.offline?.active
      ) {
        const { events } = decide(
          host,
          cfg,
          all,
          [{ source: "offline", ok: false }],
          at,
        );
        await this.state.saveSample(host, cfg, cfg.stats || {}, events);
      }
      const reminder = renewal(cfg, at);
      if (reminder)
        await this.state.saveSample(host, cfg, cfg.stats || {}, [reminder]);
      for (const f of Object.values(cfg.frames || {}))
        if (f.at + f.step + 120 < at) frames.push(f);
    }
    await this.state.expireTickets(at);
    return {
      at,
      frames: frames.sort((a, b) => a.at - b.at).slice(0, 30),
      batch: await this.state.legacyFrames(at),
    };
  }
  flush(work) {
    return maintenance(this, work);
  }
}
