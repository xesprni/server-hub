// Run against the real Workers Assets binding of an isolated build.
import { readFile, readdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { inventory, invalid, mime } from "./notice-edge.mjs";

const [app, origin, mode] = process.argv.slice(2);
assert(["portal", "console"].includes(app));
assert.match(origin, /^http:\/\/127\.0\.0\.1:\d+$/);
const request = (path, method) =>
  fetch(origin + path, {
    method,
    redirect: "manual",
    headers: { Accept: "text/html" },
  });
if (mode === "missing") {
  for (const method of ["GET", "HEAD"]) {
    const r = await request("/LICENSE", method);
    assert.equal(r.status, 404);
    assert.equal(await r.text(), "");
  }
  console.log("PASS real missing notice", app);
} else {
  const portal = app === "portal";
  const paths = await inventory(portal);
  const logos = (await readdir(app + "/dist/assets")).filter((f) =>
    /^(RIPE-NCC|RouteViews)-[\w-]{8}\.png$/.test(f),
  );
  assert.equal(logos.length, 2);
  for (const path of [...paths, ...logos.map((f) => "/assets/" + f)]) {
    const bytes = await readFile(app + "/dist" + path);
    for (const method of ["GET", "HEAD"]) {
      const res = await request(path, method);
      assert.equal(res.status, 200, path);
      assert.equal(
        res.headers.get("content-type")?.split(";")[0],
        mime(path),
        path,
      );
      assert.equal(res.headers.get("x-content-type-options"), "nosniff");
      assert.equal(res.headers.get("referrer-policy"), "no-referrer");
      assert.match(
        res.headers.get("content-security-policy"),
        /frame-ancestors 'none'/,
      );
      assert.match(
        res.headers.get("cache-control"),
        path.startsWith("/assets/") ? /immutable/ : /no-store/,
      );
      const data = Buffer.from(await res.arrayBuffer());
      assert(data.equals(method === "GET" ? bytes : Buffer.alloc(0)), path);
    }
    assert.equal((await request(path, "POST")).status, 405, path);
  }
  for (const path of [
    ...invalid,
    ...(portal
      ? ["/assets/unknown-12345678.png"]
      : ["/ibm-plex-mono-OFL.txt", "/plus-jakarta-sans-OFL.txt"]),
  ]) {
    const r = await request(path, "GET");
    assert.equal(r.status, 404, path);
  }
  console.log(
    "PASS real " + app + " edge GET/HEAD byte and MIME checks",
    paths.length,
    "notices, 2 logos, denied writes and unknown paths",
  );
}
