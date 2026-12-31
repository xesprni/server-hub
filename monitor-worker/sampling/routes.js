import { fail, reply, valid } from "../runtime/http.js";
import { Ingest } from "./ingest.js";
import { FleetSettings } from "./fleet.js";
export function routes(ctx, m) {
  const service = new FleetSettings(m);
  const ingest = new Ingest(m);
  return {
    "/snapshot": async ({ v }) => {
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
      return reply(await service.snapshot(v.epochs));
    },
    "/settings": async ({ v }) => {
      if (
        !Number.isInteger(v.window) ||
        v.window < 60 ||
        3600 % v.window ||
        !Number.isInteger(v.retention) ||
        v.retention < 1 ||
        v.retention > 365
      )
        return fail();
      return reply(await ctx.blockConcurrencyWhile(() => service.settings(v)));
    },
    "/configure": async ({ v }) => {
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
      const applied = await ctx.blockConcurrencyWhile(() =>
        service.configure(changes),
      );
      return applied ? reply({ ok: true }) : fail(429);
    },
    "/usage": async ({ v }) => {
      if (!valid(v.host) || v.epochs != null) return fail();
      const usage = await service.usage(
        v.host,
        v.global === true,
        v.generation,
      );
      return usage ? reply(usage) : fail(403);
    },
    "/sample": async ({ v, req }) => {
      if (!valid(v.host) || v.epochs != null) return fail();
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
      const out = await ctx.blockConcurrencyWhile(() =>
        ingest.sample(v, digest),
      );
      if (out.events)
        ctx.waitUntil(m.drain().catch(() => console.warn("incident backlog")));
      delete out.events;
      return out.error ? fail(out.error) : reply(out);
    },
  };
}
