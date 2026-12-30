// Assert behavior on an actual built Assets binding, without following redirects.
import assert from "node:assert/strict";
const root = process.env.TEST_EDGE || "http://127.0.0.1:18788";
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(root));
const home = await (await fetch(root)).text();
const js = home.match(/src="([^"]+\.js)"/)[1],
  css = home.match(/href="([^"]+\.css)"/)[1];
const checks = [
  ["/", 200, "text/html"],
  ["/index.html", 200, "text/html"],
  ["/hosts", 200, "text/html"],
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
    !csp.includes("frame-ancestors 'none'") ||
    csp.includes("127.0.0.1:*") ||
    nosniff !== "nosniff" ||
    referrer !== "no-referrer" ||
    frame !== "DENY" ||
    !cache.includes([js, css].includes(path) ? "immutable" : "no-store")
  )
    failures.push(path);
}
assert.deepEqual(failures, []);
