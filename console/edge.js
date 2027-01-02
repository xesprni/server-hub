import { noticeType, serveNotice } from "../shared/web/static-notices.mjs";

const route =
  /^\/(?:hosts|upgrades|notifications|quota-events|monitor|alerts|billing|releases|artifacts|release-policies|nodes|machines|subscriptions|traffic|roles|grants|display-grants|audit-events)(?:\/[a-zA-Z0-9_.-]+)?\/?$/;
const routingPage = /^\/routing(?:\/sources)?\/?$/;
function policy(env) {
  const origins = ["'self'"];
  if (env)
    for (const value of [env.HUB_ORIGIN, env.MONITOR_ORIGIN]) {
      if (!value) throw Error("origin is required");
      const url = new URL(value);
      if (
        value !== url.origin ||
        !(
          url.protocol === "https:" ||
          (url.protocol === "http:" && url.hostname === "127.0.0.1")
        )
      )
        throw Error("invalid origin");
      origins.push(value);
      if (value === env.MONITOR_ORIGIN)
        origins.push(value.replace(/^http/, "ws"));
    }
  return (
    "default-src 'self'; connect-src " +
    [...new Set(origins)].join(" ") +
    "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"
  );
}
function secure(response, csp, hashed) {
  const res = new Response(response.body, response);
  res.headers.set("X-Content-Type-Options", "nosniff");
  res.headers.set("Referrer-Policy", "no-referrer");
  res.headers.set("X-Frame-Options", "DENY");
  res.headers.set("Content-Security-Policy", csp);
  res.headers.set(
    "Cache-Control",
    hashed ? "public, max-age=31536000, immutable" : "no-store",
  );
  return res;
}
export default {
  async fetch(request, env) {
    const path = new URL(request.url).pathname;
    let csp = policy(null);
    const error = (status, text) =>
      secure(
        new Response(request.method === "HEAD" ? null : text, {
          status,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        }),
        csp,
        false,
      );
    try {
      csp = policy(env);
      const notice = noticeType(path, false);
      if (notice)
        return secure(
          await serveNotice(request, env.ASSETS, notice),
          csp,
          false,
        );
      const page =
        path === "/" ||
        path === "/index.html" ||
        route.test(path) ||
        routingPage.test(path) ||
        /^\/commerce\/(?:plans|customers|channels)\/?$/.test(path);
      const asset = /^\/assets\/[\w-][\w.-]*\.(?:css|js|svg|woff2|png)$/.test(
        path,
      );
      if ((!page && !asset) || /\/v\d+(?:\/|$)/i.test(path))
        return error(404, "Not found");
      if (!["GET", "HEAD"].includes(request.method))
        return error(405, "Method not allowed");
      const result = await env.ASSETS.fetch(
        page
          ? new Request(new URL("/", request.url), { method: request.method })
          : request,
      );
      if (
        result.status === 404 ||
        (result.ok &&
          asset &&
          result.headers.get("content-type")?.includes("text/html"))
      ) {
        result.body?.cancel().catch(() => {});
        return error(404, "Not found");
      }
      if (!result.ok && result.status !== 304) {
        result.body?.cancel().catch(() => {});
        return error(503, "Assets unavailable");
      }
      return secure(result, csp, asset && /-[\w-]{8,}\./.test(path));
    } catch {
      return error(503, "Assets unavailable");
    }
  },
};
