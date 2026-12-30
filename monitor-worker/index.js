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
const fail = (status = 400) => new Response("Request refused", { status });
const reply = (data) =>
  Response.json(data, { headers: { "Cache-Control": "no-store" } });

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
    try {
      return await env.FLEET.get(env.FLEET.idFromName("default")).fetch(req);
    } catch {
      return fail(503);
    }
  },
};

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
      const ticket = await this.monitor.redeem(
        await sha(url.searchParams.get("ticket") || ""),
      );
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
    }
    let v;
    try {
      v = await req.json();
    } catch {
      return fail();
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) return fail();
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
      return reply(await this.monitor.settings(v));
    }
    if (path === "/configure") {
      const changes = v.changes ?? [v];
      if (
        !Array.isArray(changes) ||
        !changes.length ||
        changes.length > 30 ||
        !changes.every((c) => valid(c?.host))
      )
        return fail();
      await this.monitor.configure(changes);
      return reply({ ok: true });
    }
    if (path === "/history" || path === "/incidents") {
      const hosts = v.hosts ?? [v.host];
      if (
        !Array.isArray(hosts) ||
        !hosts.length ||
        hosts.length > 30 ||
        !hosts.every(valid)
      )
        return fail();
      if (path === "/incidents")
        return reply(await this.monitor.incidents(hosts));
      if (
        !Number.isSafeInteger(v.from) ||
        !Number.isSafeInteger(v.until) ||
        v.until <= v.from ||
        v.until - v.from > 32 * 86400 ||
        !Number.isSafeInteger(v.offset ?? 0) ||
        (v.offset ?? 0) < 0
      )
        return fail();
      return reply(await this.monitor.historyFor(hosts, v));
    }
    if (!valid(v.host)) return fail();
    if (path === "/usage") return reply(await this.monitor.usage());
    if (path === "/ticket") {
      const ticket = crypto.randomUUID();
      await this.monitor.issue(await sha(ticket), v.host);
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
          !Number.isFinite(s.value) ||
          s.value < 0 ||
          s.value > 1e16,
      ) ||
      new Set(v.samples.map((s) => s.source)).size !== v.samples.length
    )
      return fail();
    const digest = await sha(
      (req.headers.get("Authorization") || "").replace(/^Bearer /, ""),
    );
    const out = await this.ctx.blockConcurrencyWhile(() =>
      this.monitor.sample(v, digest),
    );
    return out.error ? fail(out.error) : reply(out);
  }
  alarm() {
    return this.monitor.alarm();
  }
  webSocketMessage(ws) {
    ws.close(1008, "read only");
  }
  webSocketClose(ws) {
    ws.close(1000);
  }
}
