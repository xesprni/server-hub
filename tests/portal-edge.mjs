// Verify every declared customer method at the same-origin edge with an in-memory upstream.
import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";
import edge from "../portal/edge.js";
const origin = "https://store.example.invalid",
  upstream = "https://backend.example.invalid";
const env = {
  PORTAL_ORIGIN: origin,
  PORTAL_API: upstream,
  ASSETS: { fetch: () => new Response(null) },
};
const manifest = (
  await readFile(new URL("./routes.tsv", import.meta.url), "utf8")
)
  .trim()
  .split("\n")
  .map((line) => line.split("\t"));
for (const [name, method, path] of manifest) {
  if (name !== "portal") continue;
  const url = path.replace("{id}", "a".repeat(36)).replace("{slug}", "review");
  test(method + " " + url, async (t) => {
    let requests = 0;
    t.mock.method(globalThis, "fetch", async (target, init) => {
      requests++;
      assert.equal(target, upstream + url);
      assert.equal(init.method, method);
      assert.equal(init.redirect, "error");
      assert.equal(init.headers.has("authorization"), false);
      assert.equal(init.headers.has("x-forwarded-for"), false);
      assert.equal(init.headers.get("cookie"), "__Host-portal=fixture");
      return new Response(null, { status: 204 });
    });
    const r = await edge.fetch(
      new Request(origin + "/api" + url, {
        method,
        headers: {
          origin,
          authorization: "must not pass",
          cookie: "unrelated=one; __Host-portal=fixture",
          "x-forwarded-for": "invalid",
        },
      }),
      env,
    );
    assert.equal(r.status, path === "/ready" ? 404 : 204);
    assert.equal(requests, path === "/ready" ? 0 : 1);
    assert(r.headers.get("Cache-Control").includes("no-store"));
    if (method !== "GET") {
      const denied = await edge.fetch(
        new Request(origin + "/api" + url, {
          method,
          headers: { origin: upstream },
        }),
        env,
      );
      assert.equal(denied.status, 403);
    }
  });
}
test("default deny, version guards, origin and document routes", async () => {
  for (const path of [
    "/api/ready",
    "/api/commerce/brand",
    "/api/subscribe/anything",
    "/api/admin",
    "/api/%6de",
    "/api/auth%2flogin",
    "/api/v1/products",
    "/v1/site-config",
    "/api/hosts",
    "/routing",
    "/api/me/sessions/abc/revoke",
    "/products/v3",
    "/assets/app.map",
  ]) {
    const r = await edge.fetch(new Request(origin + path), env);
    assert.equal(r.status, 404, path);
  }
  for (const path of [
    "/",
    "/products",
    "/products/sample",
    "/auth",
    "/auth/reset",
    "/account",
    "/account/security",
    "/finance",
    "/services",
    "/cart",
  ]) {
    const r = await edge.fetch(new Request(origin + path), env);
    assert.equal(r.status, 200);
    assert.match(
      r.headers.get("content-security-policy"),
      /frame-ancestors 'none'/,
    );
    assert.equal(
      (await edge.fetch(new Request(upstream + path), env)).status,
      404,
    );
  }
});
