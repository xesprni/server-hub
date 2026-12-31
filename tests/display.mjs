// Requires a disposable, opt-in loopback display and Hub. No external hosts.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
const {
  TEST_HUB: hub,
  DISPLAY_ORIGIN: site,
  BOOTSTRAP_KEY: admin,
} = process.env;
for (const url of [hub, site]) assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(url));
const prefix = "screen" + randomUUID().slice(0, 12);
async function call(
  origin,
  path,
  key,
  data,
  expected = 200,
  method = data ? "POST" : "GET",
) {
  const res = await fetch(origin + path, {
    redirect: "error",
    headers: {
      ...(key ? { authorization: "Bearer " + key } : {}),
      "content-type": "application/json",
    },
    method,
    body: data ? JSON.stringify(data) : undefined,
  });
  assert.equal(res.status, expected, path);
  if (origin === site)
    assert.match(res.headers.get("cache-control") || "", /no-store/);
  if (expected === 200) return res.json();
}
const post = (path, data) => call(hub, path, admin, data);
for (const id of ["one", "two"]) {
  const { enrollment } = await post("/enrollments", {
    host: prefix + id,
    group: prefix + id,
  });
  await call(hub, "/agent/register", enrollment, {
    protocol: 1,
    os: "linux",
    arch: "aarch64",
    version: "one",
    caps: ["monitor"],
  });
}
const issue = async (group) =>
  (
    await post("/display-grants", {
      name: prefix,
      groups: [prefix + group],
      days: 1,
    })
  ).key;
const key = await issue("one");
await call(site, "/status", null, null, 401);
await call(site, "/status", admin, null, 401);
await call(site, "/hosts", key, null, 404);
await call(site, "/monitor-ticket", key, {}, 404);
await call(hub, "/me", key, null, 401);
await call(hub, "/monitor-ticket", key, { host: prefix + "one" }, 401);
await call(site, "/status?test=1", key, null, 403);
const r = await call(site, "/status", key);
assert.deepEqual(Object.keys(r), ["rows"]);
assert.equal(r.rows.length, 1);
assert.deepEqual(Object.keys(r.rows[0]).sort(), [
  "cpu",
  "disk",
  "memory",
  "online",
]);
assert(!JSON.stringify(r).includes(prefix));
const rotate = await issue("two");
await call(site, "/status", key, null, 401);
await call(
  hub,
  "/hosts/" + prefix + "two/group",
  admin,
  { group: prefix + "one" },
  200,
  "PUT",
);
assert.equal((await call(site, "/status", rotate)).rows.length, 0);
await post("/display-grants/" + prefix + "/revoke", {});
await call(site, "/status", rotate, null, 401);
for (const id of ["one", "two"])
  await post("/hosts/" + prefix + id + "/revoke", {});
console.log(
  "PASS separate origins, unauthenticated, cross group, move, cache, field allowlist, rotation, revocation",
);
