import { DurableObject } from "cloudflare:workers";
import { fail } from "./runtime/http.js";
import { routes as liveRoutes } from "./live/routes.js";
import { routes as sampleRoutes } from "./sampling/routes.js";
import { routes as archiveRoutes } from "./archive/routes.js";
import { Tickets } from "./live/repository/tickets.js";
import { Live } from "./live/sockets.js";
import { History } from "./archive/repository/history.js";
import { State } from "./sampling/repository/state.js";
import { Leases } from "./alerts/repository/leases.js";
import { tick } from "./sampling/tick.js";
import { maintenance } from "./alerts/maintenance.js";
import { drain } from "./alerts/delivery.js";

// Rust owns public ingress. Dispatch only requests from the internal DO protocol.
export { default } from "./build/index.js";
export class Fleet extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    const step = Number(env.WINDOW || 300);
    if (!Number.isInteger(step) || step < 60 || 3600 % step)
      throw Error("invalid window");
    const monitor = {
      env,
      step,
      live: new Live(ctx),
      state: new State(ctx),
      history: new History(env),
      tickets: new Tickets(ctx),
      leases: new Leases(env),
      drain: () => drain(monitor),
      flush: (work) => maintenance(monitor, work),
    };
    this.monitor = monitor;
    this.routes = {
      ...liveRoutes(ctx, monitor),
      ...sampleRoutes(ctx, monitor),
      ...archiveRoutes(monitor),
    };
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
    if (!Object.hasOwn(this.routes, path)) return fail(404);
    const handle = this.routes[path];
    if (path === "/live") return await handle({ req, url });
    let v;
    try {
      v = await req.json();
    } catch {
      return fail();
    }
    if (!v || typeof v !== "object" || Array.isArray(v)) return fail();
    return await handle({ req, url, path, v });
  }
  async alarm() {
    const work = await this.ctx.blockConcurrencyWhile(() => tick(this.monitor));
    return this.monitor.flush(work);
  }
  webSocketMessage(ws) {
    ws.close(1008, "read only");
  }
  webSocketClose(ws) {
    ws.close(1000);
  }
}
