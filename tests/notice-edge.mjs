import assert from "node:assert/strict";
import { readdir } from "node:fs/promises";
import test from "node:test";

// Derive the expected inventory independently from the production allowlist.
export async function inventory(portal) {
  const files = await readdir(new URL("../LICENSES/", import.meta.url));
  return [
    "/LICENSE",
    "/THIRD_PARTY_NOTICES.md",
    "/bundled-licenses.json",
    ...files.map((f) => "/LICENSES/" + f),
    ...(portal ? ["/ibm-plex-mono-OFL.txt", "/plus-jakarta-sans-OFL.txt"] : []),
  ];
}
export function mime(path) {
  if (path.endsWith(".png")) return "image/png";
  if (path.endsWith(".md")) return "text/markdown";
  if (path.endsWith(".json")) return "application/json";
  if (path.endsWith(".tsv")) return "text/tab-separated-values";
  return "text/plain";
}
export const invalid = [
  "/LICENSES",
  "/LICENSES/",
  "/LICENSE/",
  "/LICENSES/sub/GPL-3.0.txt",
  "/LICENSES/.private.txt",
  "/LICENSES/other.txt",
  "/LICENSES/RIPE-RIS.txt.map",
  "/LICENSES/RouteViews.png.old",
  "/LICENSES/..%2fLICENSE",
  "/LICENSES/%2fLICENSE",
  "/LICENSES%5cREADME.md",
  "/LICENSES/README.md/other",
  "/LICENSES//README.md",
  "/LICENSES/LICENSE",
  "/THIRD_PARTY_NOTICES.md.bak",
  "/license",
  "/README.md",
  "/notices.json",
  "/.env",
  "/.git/config",
  "/_headers",
  "/index.html.map",
  "/other-OFL.txt",
  "/api/LICENSE",
  "/assets/.hidden.js",
  "/assets/test.js.map",
  "/assets/sub/RouteViews-7q4luWm-.png",
];
export function suite(edge, portal) {
  const origin = "https://site.example.invalid";
  const env = {
    HUB_ORIGIN: origin,
    MONITOR_ORIGIN: origin,
    PORTAL_ORIGIN: origin,
  };
  const call = (path, method, fetch) =>
    edge.fetch(new Request(origin + path, { method }), {
      ...env,
      ASSETS: { fetch },
    });
  test("exact public inventory, read-only, MIME and no-store", async () => {
    for (const path of await inventory(portal)) {
      for (const method of ["GET", "HEAD"]) {
        let seen = 0;
        const response = await call(path, method, (r) => {
          seen++;
          assert.equal(r.method, method);
          assert.equal(r.url, origin + path);
          return new Response("fixture", {
            headers: { "Content-Type": "application/octet-stream" },
          });
        });
        assert.equal(seen, 1);
        assert.equal(response.status, 200, path);
        assert.equal(
          response.headers.get("content-type").split(";")[0],
          mime(path),
        );
        assert.match(response.headers.get("cache-control"), /no-store/);
        assert.equal(response.headers.get("x-content-type-options"), "nosniff");
        assert.equal(response.headers.get("referrer-policy"), "no-referrer");
        assert.match(
          response.headers.get("content-security-policy"),
          /frame-ancestors 'none'/,
        );
        assert.equal(await response.text(), method === "HEAD" ? "" : "fixture");
      }
      let seen = false;
      for (const method of ["POST", "PATCH", "PUT", "DELETE", "OPTIONS"]) {
        const r = await call(path, method, () => {
          seen = true;
        });
        assert.equal(r.status, 405, path);
      }
      assert(!seen);
    }
  });
  test("unknown or nested notice paths never reach ASSETS", async () => {
    let seen = false;
    for (const path of [
      ...invalid,
      ...(portal
        ? []
        : ["/ibm-plex-mono-OFL.txt", "/plus-jakarta-sans-OFL.txt"]),
    ]) {
      const r = await call(path, "GET", () => {
        seen = true;
        return new Response("unexpected");
      });
      assert.equal(r.status, 404, path);
    }
    assert(!seen);
  });
  test("missing notice, HTML fallback and upstream redirects fail closed", async () => {
    for (const method of ["GET", "HEAD"]) {
      for (const status of [200, 302, 404, 502]) {
        const r = await call(
          "/LICENSE",
          method,
          () =>
            new Response("<html>not a license</html>", {
              status,
              headers: {
                "Content-Type": "text/html; charset=utf-8",
                location: "/secret",
              },
            }),
        );
        assert.equal(r.status, status === 502 ? 503 : 404);
        assert.equal(r.headers.has("location"), false);
        assert.equal(await r.text(), "");
      }
    }
  });
}
