import { resource, enrich, estimate } from "../domain/resources.js";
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
import { enqueue, drain } from "./events.js";
const watch = (cfg, source) =>
  cfg.probes?.includes(source) || cfg.sources?.includes(source);
const online = (cfg, at) => at - cfg.last <= (cfg.rules?.offline || 180);
const prior = (value, bound) =>
  typeof value === "number"
    ? { count: value, active: value >= bound }
    : value || { count: 0, active: false };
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
    const revoked = await this.state.configure(changes, time());
    for (const h of revoked) this.live.revoke(h);
  }
  async invalidate(events) {
    await this.state.invalidate(events);
    this.live.invalidate(events, time());
  }
  async issue(
    hash,
    { host, actor = "control", role, session, stamp = 0, expires },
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
    if (
      !Number.isSafeInteger(t.expires) ||
      t.expires <= at ||
      !Number.isSafeInteger(stamp) ||
      !(await this.state.host(host)) ||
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
      (await this.state.host(t.host)) &&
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
  async usage(host, global) {
    const settings = await this.state.settings(),
      step = windowFor(time(), settings, this.step);
    const active = global
      ? Array.from((await this.state.hosts()).values())
      : [await this.state.host(host)].filter(Boolean);
    return {
      time: time(),
      window: step,
      settings,
      ...estimate(active, step, this.env),
      viewers: this.live.count(global ? undefined : host),
      ...(global ? await this.state.stats() : {}),
    };
  }
  historyFor(hosts, v) {
    return this.history.history(hosts, v);
  }
  incidents(hosts) {
    return this.history.incidents(hosts);
  }
  async sample(v, digest) {
    const { host } = v,
      latest = await this.state.host(host);
    if (!latest || !core.same_digest(latest.digest, digest))
      return { error: 401 };
    if (v.seq <= latest.seq || Math.abs(time() - v.at) > 120)
      return { error: 409 };
    const samples = enrich(v.samples, latest.rules || {});
    const labels = samples.map((s) => s.source),
      sources = new Set([...(latest.sources || []), ...labels]);
    if (sources.size > 96) return { error: 400 };
    const rules = latest.rules || {},
      step = windowFor(v.at, await this.state.settings(), this.step),
      at = core.bucket(v.at, step);
    const buckets = await this.state.buckets(host, labels, at),
      previous = await this.state.failures(host, [
        ...labels,
        "offline",
        ...labels.map((k) => "interrupted:" + k),
      ]),
      changes = {};
    const group = { cfg: latest };
    for (const s of samples) {
      const rule = { ...rules, ...rules.targets?.[s.source] };
      const signal = core.observation(
        s.value ?? NaN,
        rule.max ?? Infinity,
        s.ok !== null,
        s.ok !== false,
      );
      await this.observe(
        host,
        s.source,
        signal,
        rule,
        previous,
        changes,
        group,
      );
      const interrupted = "failure:" + host + ":interrupted:" + s.source;
      if (signal === 1 && previous.get(interrupted)) {
        changes[interrupted] = false;
        // A host heartbeat alone cannot close a target incident.
        if (
          !prior(
            previous.get("failure:" + host + ":" + s.source),
            threshold(rule, s.source),
          ).active
        )
          enqueue(changes, eventFor(host, s.source, true, rule, 0, 1, true));
      }
      changes[buckets.key(s.source)] = bucket(
        buckets.previous(s.source),
        host,
        s,
        at,
        step,
        signal === 1,
      );
    }
    await this.observe(host, "offline", 1, rules, previous, changes, group);
    const viewers = this.live.audience(host, time()),
      stats = (await this.state.stats()) || {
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
    viewers.send({ ...v, samples });
    return {
      interval: viewers.count ? rules.fast || 2 : rules.idle || 60,
      targets: latest.probes || [],
      events: Object.keys(changes).some((k) => k.startsWith("event:")),
    };
  }
  async observe(host, source, signal, rule, previous, changes, group) {
    const key = "failure:" + host + ":" + source,
      bound = threshold(rule, source),
      old = prior(previous.get(key), bound);
    const next = core.transition(old.count, old.active, signal, bound),
      active = Boolean(next & 65536),
      count = next & 65535;
    if (active === old.active && count === old.count) return;
    changes[key] = { count, active };
    if (active === old.active) return;
    let level = Number(active),
      points = 0;
    if (
      source === "offline" ||
      !(resource(source) || source.startsWith("svc-"))
    ) {
      group.entries ??= Array.from(await this.state.hosts(), ([k, c]) => [
        k.slice(5),
        c,
      ]);
      const peers = group.entries.filter(([id]) => id !== host);
      if (source === "offline") {
        if (active)
          for (const probe of group.cfg.probes || []) {
            if (!peers.some(([, cfg]) => watch(cfg, probe))) {
              changes["failure:" + host + ":interrupted:" + probe] = true;
              enqueue(
                changes,
                eventFor(
                  host,
                  probe,
                  !active,
                  { ...rule, ...rule.targets?.[probe] },
                  level,
                  1,
                  true,
                ),
              );
            }
          }
      } else {
        const others = peers.filter(([, c]) => watch(c, source));
        points = 1 + others.length;
        const regions = new Set();
        if (active) {
          regions.add(group.cfg.region || host);
          const onlinePeers = others.filter(([, c]) => online(c, time()));
          for (const [id, cfg, value] of onlinePeers.length
            ? await this.state.regions(source, onlinePeers)
            : []) {
            if (
              prior(
                value,
                cfg.rules?.targets?.[source]?.failures ||
                  cfg.rules?.failures ||
                  3,
              ).active
            )
              regions.add(cfg.region || id);
          }
          level = core.severity(regions.size);
        }
      }
    }
    enqueue(changes, eventFor(host, source, !active, rule, level, points));
  }
  drain() {
    return drain(this.state, this.history, (e) =>
      this.live.defer(notify(this.history, this.env, e, this.transport)),
    );
  }
  async tick() {
    await this.state.schedule();
    const at = time();
    this.live.invalidate([], at);
    const entries = Array.from(await this.state.hosts(), ([k, c]) => [
      k.slice(5),
      c,
    ]);
    for (const [host, cfg] of entries.filter(([, c]) => !online(c, at))) {
      const changes = {};
      await this.observe(
        host,
        "offline",
        0,
        cfg.rules || {},
        await this.state.offline([host]),
        changes,
        { cfg, entries },
      );
      await this.state.saveOffline(changes);
    }
    await this.state.expireTickets(at);
    return { at, batch: await this.state.expired(at, this.step) };
  }
  async flush({ at, batch }) {
    this.live.defer(this.drain());
    this.live.defer(retry(this.history, this.env, this.transport));
    if (batch.length) {
      await this.history.flush(batch.map(([, b]) => b));
      await this.state.remove(batch.map(([k]) => k));
    }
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
