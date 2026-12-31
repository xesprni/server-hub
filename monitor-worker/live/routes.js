import { fail, reply, valid } from "../runtime/http.js";
import { Access } from "./access.js";
const sha = async (t) =>
  Array.from(
    new Uint8Array(
      await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t)),
    ),
    (b) => b.toString(16).padStart(2, "0"),
  ).join("");

export function routes(ctx, m) {
  const service = new Access(m);
  return {
    "/live": async ({ req, url }) => {
      const hash = await sha(url.searchParams.get("ticket") || "");
      return ctx.blockConcurrencyWhile(async () => {
        const ticket = await service.redeem(hash);
        if (!ticket) return fail(401);
        if (
          req.headers.get("Upgrade") !== "websocket" ||
          ctx.getWebSockets().length >= 120
        )
          return fail();
        const pair = new WebSocketPair();
        ctx.acceptWebSocket(pair[1], [ticket.host]);
        pair[1].serializeAttachment(ticket);
        return new Response(null, { status: 101, webSocket: pair[0] });
      });
    },
    "/revoke-live": async ({ v }) => {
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
      await ctx.blockConcurrencyWhile(() => service.invalidate(v.events));
      return reply({ ok: true });
    },
    "/ticket": async ({ v }) => {
      if (v.host === "!fleet") {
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
      const ticket = crypto.randomUUID();
      const digest = await sha(ticket);
      const issued = await ctx.blockConcurrencyWhile(() =>
        service.issue(digest, v),
      );
      if (!issued) return fail(403);
      return reply({ ticket });
    },
  };
}
