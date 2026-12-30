// Static navigation falls back to index.html only for console resources.
export default {
  async fetch(request, env) {
    const { pathname } = new URL(request.url);
    if (
      !/^\/(?:hosts|upgrades|notifications|quota-events|monitor|releases|artifacts|release-policies|nodes|subscriptions|traffic|roles|grants|audit-events)(?:\/[a-zA-Z0-9_.-]+)?\/?$/.test(
        pathname,
      ) &&
      pathname !== "/" &&
      !pathname.startsWith("/assets/") &&
      pathname !== "/index.html"
    )
      return new Response("Not found", { status: 404 });
    return env.ASSETS.fetch(request);
  },
};
