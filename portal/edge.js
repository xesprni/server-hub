import { noticeType, serveNotice } from "../shared/web/static-notices.mjs";

const pages =
  /^\/(?:index\.html|products(?:\/[a-z][a-z0-9-]{1,63})?|auth(?:\/(?:register|verify|recover|reset))?|account(?:\/(?:security|messages))?|finance|services(?:\/[a-f0-9-]{36})?|cart|checkout|payment\/[a-f0-9-]{36})?$/;
const assets = /^\/assets\/[\w-][\w.-]*\.(?:js|css|woff2|svg)$/;
const creditLogo = /^\/assets\/(?:RIPE-NCC|RouteViews)-[\w-]{8}\.png$/;
const allowed = {
  GET: /^\/(?:inbox(?:\/unread)?|cart|orders(?:\/[a-f0-9-]{36})?|wallet(?:\/ledger)?|services(?:\/[a-f0-9-]{36}\/usage)?|site-config|products(?:\/[a-z][a-z0-9-]{1,63})?|auth\/context|me(?:\/(?:sessions|security))?)$/,
  POST: /^\/(?:inbox\/(?:read-all|[a-f0-9-]{36}\/read)|services\/[a-f0-9-]{36}\/(?:links\/(?:reveal|rotate)|credentials\/reset)|cart\/(?:items(?:\/[a-f0-9-]{36}\/remove)?|clear)|orders(?:\/[a-f0-9-]{36}\/(?:cancel|resume))?|auth\/(?:register|login|logout|verifications(?:\/confirm)?|recovery(?:\/confirm)?)|me\/(?:password|mfa\/(?:enroll|confirm|disable)|sessions\/(?:revoke-others|[a-f0-9-]{36}\/revoke)))$/,
  PATCH: /^\/(?:me|cart\/items\/[a-f0-9-]{36})$/,
};
function secure(response, immutable = false) {
  const r = new Response(response.body, response);
  r.headers.set(
    "content-security-policy",
    "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'",
  );
  r.headers.set("referrer-policy", "no-referrer");
  r.headers.set("x-content-type-options", "nosniff");
  r.headers.set(
    "cache-control",
    immutable && r.ok
      ? "public,max-age=31536000,immutable"
      : "private,no-store",
  );
  return r;
}
export default {
  async fetch(request, env) {
    const url = new URL(request.url),
      { pathname: path } = url;
    const fail = (status) => secure(new Response(null, { status }));
    if (
      url.origin !== env.PORTAL_ORIGIN ||
      /\/v\d+(\/|$)/i.test(path) ||
      path.includes("%")
    )
      return fail(404);
    const method = request.method;
    if (path.startsWith("/api/")) {
      const endpoint = path.slice(4);
      if (!Object.hasOwn(allowed, method) || !allowed[method].test(endpoint))
        return fail(404);
      const backend = new URL(env.PORTAL_API);
      if (
        backend.origin !== env.PORTAL_API ||
        !(
          backend.protocol === "https:" ||
          (backend.protocol === "http:" && backend.hostname === "127.0.0.1")
        )
      )
        return fail(503);
      if (method !== "GET" && request.headers.get("origin") !== url.origin)
        return fail(403);
      const headers = new Headers();
      // The socket adapter is supplied by the host. On Workers the platform
      // replaces CF-Connecting-IP. Never reuse a visitor's forwarding chain.
      const source =
        typeof env.clientAddress === "function"
          ? env.clientAddress()
          : request.cf
            ? request.headers.get("cf-connecting-ip")
            : null;
      const field = (env.CLIENT_IP_HEADER ?? "X-Portal-Client-IP")
        .trim()
        .toLowerCase();
      if (
        !/^(?:x-[a-z0-9-]+|true-client-ip|cf-connecting-ip)$/.test(field) ||
        field === "x-portal-csrf" ||
        field === "x-portal-poll" ||
        field.length > 64
      )
        return fail(503);
      if (source && /^[a-f0-9:.]{2,45}$/i.test(source))
        headers.set(field, source);
      const session =
        url.protocol === "https:"
          ? "__Host-portal"
          : "local_portal_" + url.port;
      const cookies = (request.headers.get("cookie") || "")
        .split(";")
        .map((v) => v.trim())
        .filter(
          (v) =>
            v.startsWith(session + "=") || v.startsWith(session + "-xsrf="),
        );
      if (cookies.length) headers.set("cookie", cookies.join("; "));
      for (const k of [
        "idempotency-key",
        "origin",
        "x-portal-csrf",
        "x-portal-poll",
        "content-type",
        "user-agent",
      ]) {
        const v = request.headers.get(k);
        if (v) headers.set(k, v);
      }
      if (Number(request.headers.get("content-length")) > 16384)
        return fail(413);
      const init = { method, headers, redirect: "manual" };
      if (request.body) {
        init.body = request.body;
        init.duplex = "half";
      }
      try {
        const upstream = await fetch(
          backend.origin + endpoint + url.search,
          init,
        );
        // Reject the entire 3xx range before copying any upstream headers or body.
        if (upstream.status >= 300 && upstream.status < 400) {
          upstream.body?.cancel().catch(() => {});
          return fail(502);
        }
        return secure(upstream);
      } catch {
        return fail(503);
      }
    }
    if (!["GET", "HEAD"].includes(method)) return fail(405);
    const notice = noticeType(path, true);
    if (notice) return secure(await serveNotice(request, env.ASSETS, notice));
    if (pages.test(path))
      return secure(
        await env.ASSETS.fetch(new Request(url.origin + "/", { method })),
      );
    if (assets.test(path) || creditLogo.test(path)) {
      const file = await env.ASSETS.fetch(request);
      if (
        file.ok &&
        /text\/html/i.test(file.headers.get("content-type") || "")
      ) {
        file.body?.cancel().catch(() => {});
        return fail(404);
      }
      return secure(file, true);
    }
    return fail(404);
  },
};
