import { Live } from "../integration/live.js";
import { History } from "../repository/history.js";
import { State } from "../repository/state.js";
import {
  core,
  bucket,
  threshold,
  eventFor,
  time,
  windowFor,
} from "../domain/metrics.js";
import { notify, retry } from "../notifications.js";
export class Monitor {
  constructor(ctx, env) {
    this.env = env;
    this.live = new Live(ctx);
    this.state = new State(ctx);
    this.history = new History(env);
    this.step = Number(env.WINDOW || 300);
    if (
      !Number.isInteger(this.step) ||
      this.step < 60 ||
      3600 % this.step !== 0
    )
      throw Error("invalid aggregation window");
  }
  async configure(changes) {
    await this.state.configure(changes, time());
    for (const h of changes) if (!h.digest) this.live.revoke(h.host);
  }
  issue(hash, host) {
    return this.state.ticket(hash, {
      host,
      until: time() + 60,
      expires: time() + 900,
    });
  }
  async redeem(hash) {
    const ticket = await this.state.consume(hash);
    return ticket && ticket.until >= time() ? ticket : null;
  }
  async settings({ window, retention }) {
    const at = time();
    const settings = {
      window,
      retention,
      previous: windowFor(at, await this.state.settings(), this.step),
      effective: core.bucket(at, 3600) + 3600,
    };
    await this.state.saveSettings(settings);
    return settings;
  }
  async usage() {
    const settings = await this.state.settings(),
      step = windowFor(time(), settings, this.step);
    const active = Array.from((await this.state.hosts()).values());
    const writes =
      (86400 / step) *
      active.reduce((n, h) => n + 1 + (h.probes?.length || 0), 0) *
      4;
    const limit = Number(this.env.WRITE_BUDGET || 100000);
    return {
      time: time(),
      window: step,
      settings,
      estimatedRollingWrites: writes,
      writeBudget: limit,
      level:
        writes >= limit
          ? "critical"
          : writes / limit >= Number(this.env.WARN_RATIO || 0.8)
            ? "warning"
            : "normal",
      basis:
        "host and assigned probe rows, index, expiry; excludes services and incidents",
      viewers: this.live.count(),
      ...(await this.state.stats()),
    };
  }
  historyFor(hosts, v) {
    return this.history.history(hosts, v);
  }
  incidents(hosts) {
    return this.history.incidents(hosts);
  }
  async sample(v, digest) {
    const { host, samples } = v,
      latest = await this.state.host(host);
    if (!latest || latest.digest !== digest) return { error: 401 };
    if (v.seq <= latest.seq || Math.abs(time() - v.at) > 120)
      return { error: 409 };
    const labels = samples.map((s) => s.source);
    const sources = new Set([...(latest.sources || []), ...labels]);
    if (sources.size > 96) return { error: 400 };
    const rules = latest.rules || {},
      step = windowFor(v.at, await this.state.settings(), this.step),
      at = core.bucket(v.at, step);
    const buckets = await this.state.buckets(host, labels, at);
    const previous = await this.state.failures(host, [...labels, "offline"]);
    const changes = {};
    for (const s of samples) {
      const rule = { ...rules, ...rules.targets?.[s.source] };
      const ok = s.ok !== false && s.value <= (rule.max ?? Infinity);
      await this.observe(host, s.source, ok, rule, previous, changes);
      changes[buckets.key(s.source)] = bucket(
        buckets.previous(s.source),
        host,
        s,
        at,
        step,
        ok,
      );
    }
    await this.observe(host, "offline", true, rules, previous, changes);
    const viewers = this.live.audience(host, time());
    const stats = (await this.state.stats()) || {
      samples: 0,
      messages: 0,
      since: time(),
    };
    stats.samples++;
    stats.messages += viewers.count;
    await this.state.saveSample(
      host,
      { ...latest, last: time(), seq: v.seq, sources: [...sources] },
      stats,
      changes,
    );
    viewers.send(v);
    return {
      interval: viewers.count ? rules.fast || 2 : rules.idle || 60,
      targets: latest.probes || [],
    };
  }
  async observe(host, source, ok, rule, previous, changes) {
    const key = "failure:" + host + ":" + source,
      bound = threshold(rule, source),
      old = previous.get(key) || 0;
    const count = core.consecutive(old, Number(ok), bound);
    if (old === count) return;
    changes[key] = count;
    if (old >= bound === count >= bound) return;
    let level = Number(count >= bound);
    if (source !== "offline") {
      const entries = Array.from(await this.state.hosts(), ([k, c]) => [
        k.slice(5),
        c,
      ]).filter(
        ([id, cfg]) =>
          id !== host &&
          source !== "host" &&
          time() - cfg.last <= (cfg.rules?.offline || 180),
      );
      const regions = new Set();
      for (const [id, cfg, state] of entries.length
        ? await this.state.regions(source, entries)
        : []) {
        if (
          state >=
          (cfg.rules?.targets?.[source]?.failures || cfg.rules?.failures || 3)
        )
          regions.add(cfg.region || id);
      }
      if (!ok) regions.add((await this.state.host(host))?.region || host);
      level = core.severity(regions.size);
    }
    const event = eventFor(host, source, ok, rule, level);
    await this.history.record(event);
    if (!event.muted) this.live.defer(notify(this.history, this.env, event));
  }
  async alarm() {
    await this.state.schedule();
    const at = time();
    const missing = Array.from(await this.state.hosts()).filter(
      ([, cfg]) => at - cfg.last > (cfg.rules?.offline || 180),
    );
    if (missing.length) {
      const previous = await this.state.offline(
          missing.map(([k]) => k.slice(5)),
        ),
        changes = {};
      for (const [key, cfg] of missing)
        await this.observe(
          key.slice(5),
          "offline",
          false,
          cfg.rules || {},
          previous,
          changes,
        );
      await this.state.saveOffline(changes);
    }
    await this.state.expireTickets(at);
    const batch = await this.state.expired(at, this.step);
    if (batch.length) {
      await this.history.flush(batch.map(([, b]) => b));
      await this.state.remove(batch.map(([k]) => k));
    }
    this.live.defer(retry(this.history, this.env));
    if (((await this.state.lastCleanup()) || 0) < at) {
      const settings = await this.state.settings();
      await this.history.prune(
        at -
          86400 * Number(settings?.retention || this.env.RETENTION_DAYS || 30),
      );
      await this.state.deferCleanup(at + 300);
    }
  }
}
