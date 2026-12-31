// Assert behavior on an actual built Assets binding, without following redirects.
import assert from "node:assert/strict";
const root = process.env.TEST_EDGE || "http://127.0.0.1:18788";
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(root));
const expectedHub =
  process.env.EDGE_HUB_ORIGIN || "https://hub.example.invalid";
const expectedMonitor =
  process.env.EDGE_MONITOR_ORIGIN || "https://monitor.example.invalid";
function cspFor(origins) {
  return (
    "default-src 'self'; connect-src " +
    [...new Set(["'self'", ...origins])].join(" ") +
    "; frame-ancestors 'none'; object-src 'none'; base-uri 'none'; form-action 'self'"
  );
}
const production = cspFor([
  expectedHub,
  expectedMonitor,
  expectedMonitor.replace(/^http/, "ws"),
]);
const home = await (await fetch(root)).text();
const js = home.match(/src="([^"]+\.js)"/)[1],
  css = home.match(/href="([^"]+\.css)"/)[1];
const checks = [
  ["/", 200, "text/html"],
  ["/index.html", 200, "text/html"],
  ["/routing?tab=plans", 200, "text/html"],
  ["/routing/sources?source=7", 200, "text/html"],
  ["/routing/sources/", 200, "text/html"],
  ["/routing/download", 404, "text/plain"],
  ["/routing/sources/7", 404, "text/plain"],
  ["/routing//sources", 404, "text/plain"],
  ["/routing%2Fsources", 404, "text/plain"],
  ["/routing/sources", 405, "text/plain", "POST"],
  ["/hosts", 200, "text/html"],
  ["/display-grants", 200, "text/html"],
  ["/subscriptions/12", 200, "text/html"],
  ["/releases/4", 200, "text/html"],
  [js, 200, "javascript"],
  [css, 200, "text/css"],
  ["/assets/nonexistent.js", 404, "text/plain"],
  ["/assets/missing.css", 404, "text/plain"],
  ["/missing", 404, "text/plain"],
  ["/v1/hosts", 404, "text/plain"],
  ["/api/v1/client/subscribe", 404, "text/plain"],
  ["/hosts", 405, "text/plain", "POST"],
];
checks.push(
  ...checks
    .filter((entry) => entry.length === 3)
    .map((entry) => [...entry, "HEAD"]),
);
let failures = [];
for (const [path, status, mime, method = "GET"] of checks) {
  let r = await fetch(root + path, {
    method,
    headers:
      method === "GET"
        ? { "Sec-Fetch-Mode": "navigate", Accept: "text/html" }
        : {},
    redirect: "manual",
  });
  if (method === "HEAD") assert.equal((await r.arrayBuffer()).byteLength, 0);
  const fields = [
    "content-type",
    "content-security-policy",
    "x-content-type-options",
    "referrer-policy",
    "x-frame-options",
    "cache-control",
  ].map((k) => r.headers.get(k) || "-");
  console.log(method, path, r.status, ...fields);
  const [type, csp, nosniff, referrer, frame, cache] = fields;
  if (
    r.status !== status ||
    !type.includes(mime) ||
    csp !== production ||
    csp.includes("127.0.0.1:*") ||
    nosniff !== "nosniff" ||
    referrer !== "no-referrer" ||
    frame !== "DENY" ||
    !cache.includes([js, css].includes(path) ? "immutable" : "no-store")
  )
    failures.push(path);
}
assert.deepEqual(failures, []);

const edge = (await import("../console/edge.js")).default;
for (const origin of [
  "",
  "bad",
  "https://example.invalid/path",
  "http://example.invalid",
]) {
  const response = await edge.fetch(new Request(root + "/hosts"), {
    HUB_ORIGIN: origin,
    MONITOR_ORIGIN: expectedMonitor,
  });
  assert.equal(response.status, 503);
  assert.equal(response.headers.get("content-security-policy"), cspFor([]));
}
const same = await edge.fetch(new Request(root + "/assets/test.js"), {
  HUB_ORIGIN: expectedHub,
  MONITOR_ORIGIN: expectedHub,
  ASSETS: { fetch: () => new Response(null, { status: 304 }) },
});
assert.equal(same.status, 304);
assert.equal(
  same.headers.get("content-security-policy"),
  cspFor([expectedHub, expectedHub.replace(/^http/, "ws")]),
);
const broken = process.env.TEST_EDGE_ERROR;
if (broken) {
  assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(broken));
  for (const method of ["GET", "HEAD"]) {
    const response = await fetch(broken + "/hosts", {
      redirect: "manual",
      method,
    });
    if (method === "HEAD")
      assert.equal((await response.arrayBuffer()).byteLength, 0);
    assert.equal(response.status, 503);
    for (const [k, v] of Object.entries({
      "content-security-policy": cspFor([]),
      "referrer-policy": "no-referrer",
      "x-frame-options": "DENY",
      "x-content-type-options": "nosniff",
      "cache-control": "no-store",
    }))
      assert.equal(response.headers.get(k), v);
    assert.match(response.headers.get("content-type"), /^text\/plain/);
  }
  console.log(
    "PASS invalid origin real Wrangler 503 and exact security headers",
  );
}
console.log(
  "PASS exact CSP, deduplicated same-origin 304 and missing or invalid origin 503",
);
