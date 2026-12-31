import { DurableObject } from "cloudflare:workers";
import { Monitor } from "./service/monitor.js";
import { valid } from "./domain/metrics.js";
const sha = async (t) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");
const fail = (status = 400) =>
  new Response("Request refused", {
    status,
    headers:
      status === 429
        ? { "Retry-After": "60", "Cache-Control": "no-store" }
        : { "Cache-Control": "no-store" },
  });
const reply = (data) =>
  Response.json(data, { headers: { "Cache-Control": "no-store" } });

// Rust owns the public ingress. Only the Durable Object protocol is handled here.
export { default } from "./build/index.js";
export class Fleet extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.monitor = new Monitor(ctx, env);
  }
  async fetch(req) {
    try {
      return await this.handle(req);
    } catch {
      return fail(503);
    }
  }
  async handle(req) {
    const url = new URL(req.url),
      path = url.pathname;
    if (path === "/live") {
      const hash = await sha(url.searchParams.get("ticket") || "");
      return this.ctx.blockConcurrencyWhile(async () => {
        const ticket = await this.monitor.redeem(hash);
        if (!ticket) return fail(401);
        if (
          req.headers.get("Upgrade") !== "websocket" ||
          this.ctx.getWebSockets().length >= 120
        )
          return fail();
        const pair = new WebSocketPair();
        this.ctx.acceptWebSocket(pair[1], [ticket.host]);
        pair[1].serializeAttachment(ticket);
        return new Response(null, { status: 101, webSocket: pair[0] });
      });
    }
    let v;
    try {
      v = await req.json();
    } catch {
      return fail();
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) return fail();
    if (path === "/snapshot") {
      if (
        !v.epochs ||
        Array.isArray(v.epochs) ||
        typeof v.epochs !== "object" ||
        Object.keys(v.epochs).length > 100 ||
        !Object.entries(v.epochs).every(
          ([id, g]) => valid(id) && Number.isSafeInteger(g) && g >= 0,
        )
      )
        return fail();
      return reply(await this.monitor.snapshot(v.epochs));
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
      return reply(
        await this.ctx.blockConcurrencyWhile(() => this.monitor.settings(v)),
      );
    }
    if (path === "/configure") {
      const changes = v.changes ?? [v];
      if (
        !Array.isArray(changes) ||
        !changes.length ||
        changes.length > 30 ||
        !changes.every(
          (c) =>
            valid(c?.host) &&
            (c.revision == null || Number.isSafeInteger(c.revision)) &&
            (c.generation == null ||
              (Number.isSafeInteger(c.generation) && c.generation >= 0)) &&
            (c.digest == null || /^[0-9a-f]{64}$/.test(c.digest)) &&
            (!c.probes ||
              (Array.isArray(c.probes) &&
                c.probes.length <= 27 &&
                c.probes.every(valid))),
        )
      )
        return fail();
      const applied = await this.ctx.blockConcurrencyWhile(() =>
        this.monitor.configure(changes),
      );
      return applied ? reply({ ok: true }) : fail(429);
    }
    if (path === "/history" || path === "/incidents") {
      const hosts = v.hosts ?? [v.host];
      if (
        !Array.isArray(hosts) ||
        !hosts.length ||
        hosts.length > 30 ||
        !hosts.every(valid) ||
        (v.epochs != null &&
          !hosts.every(
            (h) =>
              Object.hasOwn(v.epochs, h) &&
              Number.isSafeInteger(v.epochs[h]) &&
              v.epochs[h] >= 0,
          ))
      )
        return fail();
      if (path === "/incidents") {
        if (v.after != null && (!Number.isSafeInteger(v.after) || v.after < 0))
          return fail();
        return reply(await this.monitor.incidents(hosts, v.after, v.epochs));
      }
      if (
        !Number.isSafeInteger(v.from) ||
        !Number.isSafeInteger(v.until) ||
        v.until <= v.from ||
        v.until - v.from > 32 * 86400 ||
        (v.cursor != null &&
          (!Number.isSafeInteger(v.cursor.at) ||
            !valid(v.cursor.host) ||
            !valid(v.cursor.source))) ||
        v.offset > 0
      )
        return fail();
      return reply(await this.monitor.historyFor(hosts, v));
    }
    if (path === "/revoke-live") {
      if (
        !Array.isArray(v.events) ||
        v.events.length > 100 ||
        !v.events.every(
          (e) =>
            ["host", "session", "actor", "role"].includes(e.kind) &&
            valid(e.target) &&
            Number.isSafeInteger(e.id),
        )
      )
        return fail();
      await this.ctx.blockConcurrencyWhile(() =>
        this.monitor.invalidate(v.events),
      );
      return reply({ ok: true });
    }
    if (path === "/ticket" && v.host === "!fleet") {
      if (
        !v.epochs ||
        Array.isArray(v.epochs) ||
        typeof v.epochs !== "object" ||
        !Object.keys(v.epochs).length ||
        Object.keys(v.epochs).length > 96 ||
        JSON.stringify(v.epochs).length > 1300 ||
        !Object.entries(v.epochs).every(
          ([id, g]) => valid(id) && Number.isSafeInteger(g) && g >= 0,
        )
      )
        return fail();
    } else if (!valid(v.host) || v.epochs != null) return fail();
    if (path === "/usage") {
      const usage = await this.monitor.usage(
        v.host,
        v.global === true,
        v.generation,
      );
      return usage ? reply(usage) : fail(403);
    }
    if (path === "/ticket") {
      const ticket = crypto.randomUUID();
      const digest = await sha(ticket);
      const issued = await this.ctx.blockConcurrencyWhile(() =>
        this.monitor.issue(digest, v),
      );
      if (!issued) return fail(403);
      return reply({ ticket });
    }
    if (
      !Number.isSafeInteger(v.seq) ||
      !Number.isInteger(v.at) ||
      !Array.isArray(v.samples) ||
      !v.samples.length ||
      v.samples.length > 40
    )
      return fail(409);
    if (
      v.samples.some(
        (s) =>
          !s ||
          !valid(s.source) ||
          s.source === "offline" ||
          (!Number.isFinite(s.value) &&
            !(s.value === null && s.ok === false)) ||
          s.value < 0 ||
          s.value > 1e16,
      ) ||
      new Set(v.samples.map((s) => s.source)).size !== v.samples.length
    )
      return fail();
    const digest = req.headers.get("X-Sample-Digest") || "";
    const out = await this.ctx.blockConcurrencyWhile(() =>
      this.monitor.sample(v, digest),
    );
    if (out.events)
      this.ctx.waitUntil(
        this.monitor.drain().catch(() => console.warn("incident backlog")),
      );
    delete out.events;
    return out.error ? fail(out.error) : reply(out);
  }
  async alarm() {
    const work = await this.ctx.blockConcurrencyWhile(() =>
      this.monitor.tick(),
    );
    return this.monitor.flush(work);
  }
  webSocketMessage(ws) {
    ws.close(1008, "read only");
  }
  webSocketClose(ws) {
    ws.close(1000);
  }
}
