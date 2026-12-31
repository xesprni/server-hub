// Run only against isolated loopback Hub and Worker services.
import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
const { TEST_HUB: hub, MONITOR_URL: edge, BOOTSTRAP_KEY: root } = process.env;
for (const endpoint of [hub, edge])
  assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+$/);
const name = "fleet" + randomUUID().slice(0, 10);
const post = async (path, body, token = root, base = hub) => {
  const r = await fetch(base + path, {
    method: body ? "POST" : "GET",
    headers: {
      authorization: "Bearer " + token,
      "content-type": "application/json",
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  assert.equal(r.status, 200, path);
  return r.json();
};
const readers = {};
for (const host of [name, name + "b"]) {
  const { enrollment } = await post("/enrollments", { host, group: host });
  const { monitor } = await post(
    "/agent/register",
    {
      protocol: 1,
      version: "lab",
      caps: ["monitor"],
      os: "linux",
      arch: "arm64",
    },
    enrollment,
  );
  readers[host] = monitor;
}
await post("/roles", { name, groups: [name], permissions: ["monitor"] });
const { key } = await post("/grants", { name, role: name });
for (let i = 0; i < 60; i++) {
  if ((await post("/alert-rules?host=" + name + "b")).synced) break;
  await wait(250);
}
const issue = async () => (await post("/monitor-fleet-ticket", {}, key)).ticket;
const open = async (token) => {
  const ws = new WebSocket(
    edge.replace(/^http/, "ws") + "/live?ticket=" + token,
  );
  await new Promise((ok, no) => {
    ws.onopen = ok;
    ws.onerror = () => no(Error("ticket refused"));
  });
  return ws;
};
const socket = await open(await issue()),
  pending = await issue();
const frames = [];
socket.onmessage = (e) => frames.push(JSON.parse(e.data));
for (const [host, monitor] of Object.entries(readers).reverse()) {
  await post(
    "/sample",
    {
      host,
      seq: Date.now(),
      at: Math.floor(Date.now() / 1000),
      samples: [
        { source: "host", value: 33, detail: { secret: "not projected" } },
      ],
    },
    monitor,
    edge,
  );
}
await wait(300);
assert.deepEqual(
  frames.map((f) => f.id),
  [name],
);
assert.equal(frames[0].cpu, 33);
assert.ok(!JSON.stringify(frames).includes("not projected"));
// Node can stay CLOSING while the local runtime holds its TCP tunnel open.
// Ensure the socket stopped delivering and the same access cannot be redeemed.
await post("/roles", { name, groups: [], permissions: ["monitor"] });
for (let i = 0; i < 80 && socket.readyState < 2; i++) await wait(100);
assert.ok(socket.readyState >= 2);
await post(
  "/sample",
  {
    host: name,
    seq: Date.now(),
    at: Math.floor(Date.now() / 1000),
    samples: [{ source: "host", value: 44 }],
  },
  readers[name],
  edge,
);
await wait(200);
assert.equal(frames.length, 1);
await assert.rejects(open(pending));
assert.deepEqual(await post("/monitor-overview", null, key), []);
assert.equal(
  (await post("/monitor-fleet-ticket", {}, key)).aggregateOnly,
  true,
);
for (const id of Object.keys(readers))
  await post("/hosts/" + id + "/revoke", {});
console.log(
  "PASS fleet applies group and epoch checks, rejects revoked connection and pending ticket",
);

process.exit(0);
