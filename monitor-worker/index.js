import { notify, retry } from "./notifications.js";
import wasm from "./core.wasm";
import { DurableObject } from "cloudflare:workers";
const core = new WebAssembly.Instance(wasm).exports;
const time = () => Math.floor(Date.now() / 1000);
const sha = async (t) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
const fail = (status = 400) => new Response("Request refused", { status });
const reply = (data) =>
  Response.json(data, { headers: { "Cache-Control": "no-store" } });
const valid = (s) =>
  typeof s === "string" && /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/.test(s);
const paths = [
  "/configure",
  "/history",
  "/settings",
  "/incidents",
  "/ticket",
  "/usage",
  "/sample",
  "/live",
];
export default {
  async fetch(req, env) {
    const path = new URL(req.url).pathname;
    if (!paths.includes(path)) return fail(404);
    if (
      req.headers.has("Origin") &&
      req.headers.get("Origin") !== env.CONSOLE_ORIGIN
    )
      return fail(403);
    if (path !== "/live" && req.method !== "POST") return fail(405);
    if (
      !["/live", "/sample"].includes(path) &&
      (!env.CONTROL_KEY ||
        env.CONTROL_KEY.length < 32 ||
        req.headers.get("Authorization") !== "Bearer " + env.CONTROL_KEY)
    )
      return fail(401);
    if (
      path !== "/live" &&
      (!req.headers.has("content-length") ||
        Number(req.headers.get("content-length")) > 65536)
    )
      return fail(413);
    return env.FLEET.get(env.FLEET.idFromName("default")).fetch(req);
  },
};
export class Fleet extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.db = env.DB;
    this.store = ctx.storage;
    this.step = Number(env.WINDOW || 300);
    if (
      !Number.isInteger(this.step) ||
      this.step < 60 ||
      3600 % this.step !== 0
    )
      throw new Error("Window must divide the UTC hour");
  }
  windowFor(at, settings) {
    return !settings
      ? this.step
      : at < settings.effective
        ? settings.previous
        : settings.window;
  }
  async fetch(req) {
    const url = new URL(req.url),
      path = url.pathname;
    if (path === "/live") {
      const key = "ticket:" + (await sha(url.searchParams.get("ticket") || ""));
      const ticket = await this.store.get(key);
      if (!ticket || ticket.until < time() || !(await this.store.delete(key)))
        return fail(401);
      if (
        req.headers.get("Upgrade") !== "websocket" ||
        this.ctx.getWebSockets().length >= 120
      )
        return fail();
      const pair = new WebSocketPair();
      this.ctx.acceptWebSocket(pair[1], [ticket.host]);
      pair[1].serializeAttachment(ticket);
      return new Response(null, { status: 101, webSocket: pair[0] });
    }
    let v;
    try {
      v = await req.json();
    } catch {
      return fail();
    }
    if (path === "/settings") {
      if (
        !Number.isInteger(v.window) ||
        v.window < 60 ||
        3600 % v.window ||
        !Number.isInteger(v.retention) ||
        v.retention < 1 ||
        v.retention > 365
      )
        return fail();
      const existing = await this.store.get("settings");
      const settings = {
        window: v.window,
        retention: v.retention,
        previous: this.windowFor(time(), existing),
        effective: core.bucket(time(), 3600) + 3600,
      };
      await this.store.put("settings", settings);
      return reply(settings);
    }
    if (!v || !valid(v.host)) return fail();
    const { host } = v;
    const key = "host:" + host;
    if (path === "/configure") {
      if (!v.digest) {
        await this.store.delete(key);
        for (const ws of this.ctx.getWebSockets(host))
          ws.close(1008, "revoked");
        return reply({ ok: true });
      }
      const prev = await this.store.get(key);
      await this.store.put(key, {
        ...v,
        last: prev?.last || time(),
        seq: prev?.digest === v.digest ? prev.seq : 0,
      });
      if (!(await this.store.getAlarm()))
        await this.store.setAlarm(Date.now() + 15000);
      return reply({ ok: true });
    }
    if (path === "/ticket") {
      const ticket = crypto.randomUUID();
      await this.store.put("ticket:" + (await sha(ticket)), {
        host,
        until: time() + 60,
        expires: time() + 900,
      });
      return reply({ ticket });
    }
    if (path === "/history") {
      if (
        !Number.isSafeInteger(v.from) ||
        !Number.isSafeInteger(v.until) ||
        v.until <= v.from ||
        v.until - v.from > 32 * 86400
      )
        return fail();
      const { results } = await this.db
        .prepare(
          "SELECT * FROM metric_5m WHERE host=? AND at>=? AND at<? AND (? IS NULL OR source=?) ORDER BY at,source LIMIT 1000 OFFSET ?",
        )
        .bind(
          host,
          v.from,
          v.until,
          v.source || null,
          v.source || null,
          v.offset || 0,
        )
        .all();
      return reply(results);
    }
    if (path === "/incidents") {
      const { results } = await this.db
        .prepare(
          "SELECT data FROM incidents WHERE host=? ORDER BY at DESC LIMIT 200",
        )
        .bind(host)
        .all();
      return reply(results.map((r) => JSON.parse(r.data)));
    }
    if (path === "/usage") {
      const stats = (await this.store.get("stats")) || {};
      const active = Array.from(
        (await this.store.list({ prefix: "host:" })).values(),
      );
      const settings = await this.store.get("settings");
      const step = this.windowFor(time(), settings);
      const windows = 86400 / step;
      const writes =
        windows *
        active.reduce((n, h) => n + 1 + (h.probes?.length || 0), 0) *
        4;
      const limit = Number(this.env.WRITE_BUDGET || 100000);
      const forecast = writes / limit;
      return reply({
        estimatedRollingWrites: writes,
        writeBudget: limit,
        level:
          forecast >= 1
            ? "critical"
            : forecast >= Number(this.env.WARN_RATIO || 0.8)
              ? "warning"
              : "normal",
        basis:
          "host and assigned probe rows, index, expiry; excludes services and incidents",
        time: time(),
        window: step,
        settings,
        viewers: this.ctx.getWebSockets().length,
        ...stats,
      });
    }
    const cfg = await this.store.get(key);
    if (
      !cfg ||
      cfg.digest !==
        (await sha(
          (req.headers.get("Authorization") || "").replace(/^Bearer /, ""),
        ))
    )
      return fail(401);
    if (
      !Number.isSafeInteger(v.seq) ||
      v.seq <= cfg.seq ||
      Math.abs(time() - v.at) > 120 ||
      !Number.isInteger(v.at) ||
      !Array.isArray(v.samples) ||
      v.samples.length > 40
    )
      return fail(409);
    for (const s of v.samples)
      if (
        !s ||
        !valid(s.source) ||
        !Number.isFinite(s.value) ||
        s.value < 0 ||
        s.value > 1e16
      )
        return fail();
    return this.ctx.blockConcurrencyWhile(async () => {
      const latest = await this.store.get(key);
      if (latest?.digest !== cfg.digest || v.seq <= latest.seq)
        return fail(409);
      const sources = new Set(latest.sources || []);
      for (const sample of v.samples) sources.add(sample.source);
      if (
        sources.size > 96 ||
        v.samples.some((s) => s.source === "offline") ||
        new Set(v.samples.map((s) => s.source)).size !== v.samples.length
      )
        return fail(400);
      const viewers = this.ctx.getWebSockets(host);
      for (const ws of viewers) {
        if (ws.deserializeAttachment().expires <= time())
          ws.close(1008, "expired");
        else ws.send(JSON.stringify(v));
      }
      const rules = latest.rules || {};
      const step = this.windowFor(v.at, await this.store.get("settings"));
      for (const s of v.samples) {
        const rule = { ...rules, ...(rules.targets?.[s.source] || {}) };
        const ok = s.ok !== false && s.value <= (rule.max ?? Infinity);
        await this.observe(host, s.source, ok, rule);
        const at = core.bucket(v.at, step),
          slot = "bucket:" + host + ":" + s.source + ":" + at;
        const previous = (await this.store.get(slot)) || {
          host,
          step,
          source: s.source,
          at,
          n: 0,
          total: 0,
          peak: 0,
          bytes: 0,
          failed: 0,
          detail: {},
        };
        previous.n++;
        previous.total += s.value;
        previous.peak = Math.max(previous.peak, s.value);
        previous.failed += ok ? 0 : 1;
        if (Number.isSafeInteger(s.bytes) && s.bytes >= 0)
          previous.bytes += s.bytes;
        if (s.detail && JSON.stringify(s.detail).length <= 4096)
          previous.detail = s.detail;
        await this.store.put(slot, previous);
      }
      await this.observe(host, "offline", true, rules);
      await this.store.put(key, {
        ...latest,
        last: time(),
        seq: v.seq,
        sources: [...sources],
      });
      const stats = (await this.store.get("stats")) || {
        samples: 0,
        messages: 0,
        since: time(),
      };
      stats.samples++;
      stats.messages += viewers.length;
      await this.store.put("stats", stats);
      return reply({
        interval: viewers.length ? rules.fast || 2 : rules.idle || 60,
        targets: latest.probes || [],
      });
    });
  }
  async observe(host, source, ok, rule) {
    const key = "failure:" + host + ":" + source,
      threshold = source === "offline" ? 1 : rule.failures || 3;
    const old = (await this.store.get(key)) || 0;
    const count = core.consecutive(old, Number(ok), threshold);
    if (count === old) return;
    await this.store.put(key, count);
    if (count >= threshold === old >= threshold) return;
    let level = Number(count >= threshold);
    if (source !== "offline") {
      const regions = new Set();
      for (const [k, cfg] of await this.store.list({ prefix: "host:" })) {
        const id = k.slice(5);
        if (
          (source === "host" && id !== host) ||
          time() - cfg.last > (cfg.rules?.offline || 180)
        )
          continue;
        const state = await this.store.get("failure:" + id + ":" + source);
        if (
          state >=
          (cfg.rules?.targets?.[source]?.failures || cfg.rules?.failures || 3)
        )
          regions.add(cfg.region || id);
      }
      level = core.severity(regions.size);
    }
    const event = {
      id: crypto.randomUUID(),
      host,
      source,
      at: time(),
      level,
      status: ok
        ? "recovered"
        : source === "offline"
          ? "offline"
          : level > 1
            ? "multi"
            : "regional",
      priority: rule.priority || "warning",
      recipient: rule.recipient || "default",
      channels: rule.channels || ["webhook", "telegram", "smtp"],
    };
    const muted = rule.muteUntil > time() || (ok && rule.recovery === false);
    event.muted = muted;
    await this.db
      .prepare("INSERT INTO incidents VALUES(?,?,?,?,?)")
      .bind(event.id, host, event.at, JSON.stringify(event), muted ? 1 : 0)
      .run();
    if (!muted) this.ctx.waitUntil(notify(this.db, this.env, event));
  }
  async alarm() {
    await this.store.setAlarm(Date.now() + 15000);
    for (const [key, cfg] of await this.store.list({ prefix: "host:" })) {
      if (time() - cfg.last > (cfg.rules?.offline || 180))
        await this.observe(key.slice(5), "offline", false, cfg.rules || {});
    }
    for (const [k, v] of await this.store.list({ prefix: "ticket:" }))
      if (time() > v.until) await this.store.delete(k);
    const batch = [];
    for (const [k, b] of await this.store.list({ prefix: "bucket:" })) {
      if (b.at + (b.step || this.step) + 120 >= time()) continue;
      batch.push([
        k,
        this.db
          .prepare("INSERT OR REPLACE INTO metric_5m VALUES(?,?,?,?,?,?,?,?,?)")
          .bind(
            b.host,
            b.source,
            b.at,
            b.n,
            b.total,
            b.peak,
            b.bytes,
            b.failed,
            JSON.stringify({ ...b.detail, window: b.step || this.step }),
          ),
      ]);
      if (batch.length >= 80) break;
    }
    if (batch.length) {
      await this.db.batch(batch.map((x) => x[1]));
      await this.store.delete(batch.map((x) => x[0]));
    }
    this.ctx.waitUntil(retry(this.db, this.env));
    if (((await this.store.get("cleanup")) || 0) < time()) {
      const settings = await this.store.get("settings");
      await this.db
        .prepare(
          "DELETE FROM metric_5m WHERE rowid IN (SELECT rowid FROM metric_5m WHERE at<? LIMIT 500)",
        )
        .bind(
          time() -
            86400 *
              Number(settings?.retention || this.env.RETENTION_DAYS || 30),
        )
        .run();
      await this.store.put("cleanup", time() + 300);
    }
  }
  webSocketMessage(ws) {
    ws.close(1008, "read only");
  }
  webSocketClose(ws) {
    ws.close(1000);
  }
}
