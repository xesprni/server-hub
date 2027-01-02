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
      assert.equal(init.redirect, "manual");
      assert.equal(init.headers.has("if-none-match"), false);
      assert.equal(init.headers.get("idempotency-key"), "stable");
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
          "If-None-Match": '"old"',
          "idempotency-key": "stable",
          authorization: "must not pass",
          cookie: "unrelated=one; __Host-portal=fixture",
          "x-forwarded-for": "invalid",
        },
      }),
      env,
    );
    assert.equal(r.status, path === "/ready" ? 404 : 204);
    assert.equal(requests, path === "/ready" ? 0 : 1);
    assert.equal(r.headers.get("referrer-policy"), "no-referrer");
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
      assert.equal(denied.headers.get("referrer-policy"), "no-referrer");
    }
  });
}
for (let status = 300; status < 400; status++) {
  test(`upstream ${status} is rejected without following or forwarding`, async (t) => {
    const calls = [];
    t.mock.method(globalThis, "fetch", async (url, init) => {
      calls.push([url, init.redirect]);
      return new Response(status === 304 ? null : "upstream content", {
        status,
        headers: {
          Location: "https://redirect.example.invalid/target",
          "Set-Cookie": "unexpected=1",
          "X-Upstream": "private",
        },
      });
    });
    const result = await edge.fetch(new Request(origin + "/api/products"), env);
    assert.deepEqual(calls, [[upstream + "/products", "manual"]]);
    assert.equal(result.status, 502);
    for (const name of ["location", "set-cookie", "x-upstream"])
      assert.equal(result.headers.has(name), false);
    assert.equal(await result.text(), "");
    assert.equal(result.headers.get("cache-control"), "private,no-store");
    assert.equal(result.headers.get("x-content-type-options"), "nosniff");
    assert.match(
      result.headers.get("content-security-policy"),
      /frame-ancestors 'none'/,
    );
  });
}
for (const status of [200, 299, 400]) {
  test(`upstream ${status} preserves the API response`, async (t) => {
    const get = t.mock.method(globalThis, "fetch", async () =>
      Response.json({ status }, { status, headers: { ETag: '"sample"' } }),
    );
    const result = await edge.fetch(
      new Request(origin + "/api/site-config"),
      env,
    );
    assert.equal(get.mock.callCount(), 1);
    assert.equal(get.mock.calls[0].arguments[1].redirect, "manual");
    assert.equal(result.status, status);
    assert.equal(result.headers.get("etag"), '"sample"');
    assert.deepEqual(await result.json(), { status });
  });
}
test("default deny, version guards, origin and document routes", async () => {
  for (const path of [
    "/api/ready",
    "/api/commerce/brand",
    "/api/commerce/channels",
    "/webhooks/stripe",
    "/api/webhooks/stripe",
    "/api/wallet/adjust",
    "/api/settle",
    "/api/sandbox",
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
    "/checkout",
    "/payment/" + "a".repeat(36),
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

for (const rejects of [false, true]) {
  test(
    "cancel rejected redirect body even if cancellation fails: " + rejects,
    async (t) => {
      let cancellations = 0;
      const fetch = t.mock.method(
        globalThis,
        "fetch",
        async () =>
          new Response(
            new ReadableStream({
              cancel() {
                cancellations++;
                if (rejects) return Promise.reject(Error("closed"));
              },
            }),
            { status: 307, headers: { location: "/blocked" } },
          ),
      );
      const result = await edge.fetch(
        new Request(origin + "/api/products"),
        env,
      );
      assert.equal(fetch.mock.callCount(), 1);
      assert.equal(fetch.mock.calls[0].arguments[1].redirect, "manual");
      assert.equal(cancellations, 1);
      assert.equal(result.status, 502);
      assert.equal(result.headers.has("location"), false);
      assert.equal(await result.text(), "");
    },
  );
}

import { imports } from "../portal/src/hooks/imports.ts";
for (const host of [
  "hub.example.com",
  "hub1.example.com",
  "hub12.example.com",
]) {
  test("Shadowrocket base64url host residue " + (host.length % 3), () => {
    const url = "https://" + host + "/subscribe/" + "a".repeat(64);
    const target = new URL(imports(url, "", "A & B")[1][1]);
    const [, encoded] = target.pathname.split("/sub://");
    assert.equal(target.host, "add");
    assert.equal(target.searchParams.get("remark"), "A & B");
    assert(/^[a-zA-Z0-9_-]+$/.test(encoded));
    assert(
      Buffer.from(encoded, "base64url").equals(
        Buffer.from(url + "?format=shadowrocket"),
      ),
    );
  });
}

import { suite } from "./notice-edge.mjs";
suite(edge, true);
test("serve client chunks, fonts and exactly the two hashed attribution images", async () => {
  for (const file of [
    "main-1a2B3c4D.js",
    "app-1a2B3c4D.css",
    "font-1a2B3c4D.woff2",
    "icon-1a2B3c4D.svg",
    "RIPE-NCC-DPluRCrj.png",
    "RouteViews-7q4luWm-.png",
  ]) {
    for (const method of ["GET", "HEAD"]) {
      const url = origin + "/assets/" + file;
      const r = await edge.fetch(new Request(url, { method }), {
        ...env,
        ASSETS: {
          fetch(req) {
            assert.equal(req.method, method);
            assert.equal(req.url, url);
            return new Response(null, {
              headers: { "content-type": "image/png" },
            });
          },
        },
      });
      assert.equal(r.status, 200);
      assert.match(r.headers.get("cache-control"), /immutable/);
    }
  }
});
test("reject unknown, unhashed, hidden and HTML substitute logo assets", async () => {
  for (const path of [
    "logo-1a2B3c4D.png",
    "RIPE-NCC.png",
    "RIPE-NCC-12.png",
    "RouteViews-7q4luWm-.png.map",
    ".private.png",
    "RIPE-NCC-12345678.png/other",
  ]) {
    assert.equal(
      (await edge.fetch(new Request(origin + "/assets/" + path), env)).status,
      404,
    );
  }
  const logo = origin + "/assets/RIPE-NCC-12345678.png";
  assert.equal(
    (await edge.fetch(new Request(logo, { method: "POST" }), env)).status,
    405,
  );
  assert.equal(
    (
      await edge.fetch(new Request(logo), {
        ...env,
        ASSETS: {
          fetch: () =>
            new Response("page", { headers: { "Content-Type": "text/html" } }),
        },
      })
    ).status,
    404,
  );
});
