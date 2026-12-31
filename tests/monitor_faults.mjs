import { randomUUID, createHash } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import assert from "node:assert/strict";
import { drain, enqueue } from "../monitor-worker/alerts/events.js";
import { notify } from "../monitor-worker/alerts/notifications.js";
const {
  MONITOR_URL: base,
  CONTROL_KEY: key,
  BOOTSTRAP_KEY: admin,
  TEST_HUB: api = "http://127.0.0.1:19818",
} = process.env;
for (const url of [base, api]) assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(url));
const now = () => Math.floor(Date.now() / 1000);
let host = "fault" + randomUUID(),
  token = randomUUID(),
  digest = createHash("sha256").update(token).digest("hex");
async function call(url, path, secret, data, method = "POST", code = 200) {
  let r = await fetch(url + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: "Bearer " + secret,
    },
    body: data && JSON.stringify(data),
    redirect: "error",
  });
  assert.equal(r.status, code, path + " " + r.status);
  if (code === 200) return r.json();
}
const post = (path, data, auth = key, code) =>
  call(base, path, auth, data, "POST", code);
const hub = (path, data, auth = admin, method, code) =>
  call(api, path, auth, data, method, code);
const rules = { failures: 5, channels: [], offline: 900 };
const cfg = { host, digest, rules, revision: 1, probes: ["solo" + host] };
const sample = (seq, ok = false) => ({
  host,
  seq,
  at: now(),
  samples: [
    { source: "host", value: 7, ok },
    { source: "solo" + host, value: ok ? 3 : null, ok },
  ],
});
await post("/configure", cfg);
for (let i = 1; i <= 4; i++) await post("/sample", sample(i), token);
await Promise.all([
  post("/configure", { ...cfg, rules: { ...rules, failures: 3 }, revision: 2 }),
  post("/sample", sample(5), token),
]);
await post("/sample", sample(6), token);
await post("/configure", cfg);
await post("/sample", sample(6), token, 409);
await post("/sample", sample(7, true), token);
await sleep(700);
const records = await post("/incidents", { host });
assert.deepEqual(records.map((e) => e.status).sort(), [
  "recovered",
  "recovered",
  "resource",
  "single",
]);
assert(records.find((e) => e.status === "single").single);
assert.equal(
  (
    await fetch(base + "/sample", {
      method: "POST",
      headers: { Authorization: token },
      body: "{}",
    })
  ).status,
  401,
);
for (const body of [
  "x".repeat(65537),
  new ReadableStream({
    start(c) {
      for (let i = 0; i < 9; i++) c.enqueue(new Uint8Array(8192));
      c.close();
    },
  }),
]) {
  const r = await fetch(base + "/sample", {
    method: "POST",
    body,
    duplex: "half",
    headers: { Authorization: "Bearer " + token },
  });
  assert.equal(r.status, 413);
}
const failureHost = "savefault" + randomUUID();
await post("/configure", {
  host: failureHost,
  digest,
  rules: { failures: 1, channels: [], offline: 900 },
});
const failInput = {
  host: failureHost,
  seq: 1,
  at: now(),
  samples: [{ source: "host", value: 1, ok: false }],
};
await post("/sample", failInput, token, 503);
await sleep(250);
assert.equal((await post("/incidents", { host: failureHost })).length, 0);
await post("/sample", { ...failInput, seq: 2 }, token);
await sleep(500);
assert.equal((await post("/incidents", { host: failureHost })).length, 1);
console.log(
  "PASS injected storage failure produced no incident before state commit",
);
const resourceHost = "metrics" + randomUUID();
await post("/configure", {
  host: resourceHost,
  digest,
  rules: {
    resources: ["memory", "rx", "gpu"],
    targets: { "resource-memory": { max: 60, failures: 1 } },
    channels: [],
    offline: 900,
  },
});
await post(
  "/sample",
  {
    host: resourceHost,
    seq: 1,
    at: now(),
    samples: [
      {
        source: "host",
        value: 25,
        detail: { ram: 75, memory: 100, rx: 500, system: { gpu: null } },
      },
    ],
  },
  token,
);
await sleep(500);
const resourceRows = await post("/incidents", { host: resourceHost });
assert.equal(resourceRows[0].source, "resource-memory");
assert.equal(resourceRows[0].status, "resource");
assert.equal((await post("/usage", { host: resourceHost })).streams, 4);
console.log("PASS resource threshold and optional metric estimates");
const pending = {};
enqueue(pending, { id: "once" });
const persisted = new Map();
const state = {
  pending: () => Object.entries(pending),
  remove: ([id]) => delete pending[id],
};
const write = {
  async record(v) {
    persisted.set(v.id, v);
    throw Error("ack lost");
  },
};
await assert.rejects(() => drain(state, write, assert.fail));
assert.equal(Object.keys(pending).length, 1);
await drain(state, { record: (v) => persisted.set(v.id, v) }, () => {});
assert.equal(persisted.size, 1);
assert.deepEqual(pending, {});
const failed = [];
const db = {
  claim: () => ({ attempts: 8 }),
  settle: (id, c, n, s, t) => failed.push([s, t]),
  complete: () => {},
};
for (const env of [
  { WEBHOOK: "http://127.0.0.1:1" },
  { RECIPIENTS: "{" },
  { WEBHOOK: "%%%" },
])
  await notify(db, env, { id: "id", channels: ["webhook"] });
assert.deepEqual(failed, Array(3).fill([-1, -1]));
console.log(
  "PASS configure/sample/replay, threshold 5->3, resource and single point, streamed and declared overflow, D1 acknowledgement loss, terminal configuration",
);
host = "live" + randomUUID();
const enroll = await hub("/enrollments", { host, group: host });
await hub(
  "/agent/register",
  {
    os: "linux",
    arch: "aarch64",
    version: "lab",
    protocol: 1,
    caps: ["monitor"],
  },
  enroll.enrollment,
);
const role = (p) =>
  hub("/roles", { name: host, groups: [host], permissions: p });
const assign = async (enabled = true) =>
  (await hub("/grants", { name: host, role: host, enabled })).key;
await role(["monitor"]);
let secret = await assign();
async function wait(fn) {
  for (let i = 0; i < 30; i++) {
    if (await fn()) return;
    await sleep(400);
  }
  throw Error("timeout");
}
await wait(
  async () =>
    (await hub("/alert-rules?host=" + host, null, admin, "GET")).synced,
);
const hosts = await hub("/hosts", null, secret, "GET");
assert.deepEqual(hosts, [{ id: host, grp: host }]);
const stats = await hub("/usage?host=" + host, null, secret, "GET");
assert.equal(stats.samples, undefined);
const getTicket = async (s) =>
  (await hub("/monitor-ticket", { host }, s)).ticket;
function opened(t) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(base.replace(/^http/, "ws") + "/live?ticket=" + t);
    ws.onerror = () => reject(Error("ticket denied"));
    ws.onopen = () => resolve(ws);
  });
}
const ended = [];
async function test(who, revoke) {
  const obsolete = await getTicket(who),
    ws = await opened(await getTicket(who));
  ended.push(
    new Promise((resolve) => (ws.onclose = (event) => resolve(event.code))),
  );
  await revoke();
  await sleep(500);
  console.log("ws after revoke", ws.readyState);
  await assert.rejects(opened(obsolete));
  await wait(() => ws.readyState >= 2);
}
const session = (await hub("/sessions", {}, secret)).session;
await test(session, () => hub("/logout", {}, session));
await hub("/me", null, session, "GET", 401);
await test(secret, () => role([]));
await role(["monitor"]);
await test(secret, () => assign(false));
secret = await assign();
await test(secret, () =>
  hub("/hosts/" + host + "/group", { group: host + "z" }, admin, "PUT"),
);
const ticket = await post("/ticket", {
  host,
  actor: host,
  stamp: 1e8,
  expires: now() + 2,
});
const sock = await opened(ticket.ticket);
await sleep(3500);
for (let i = 0; i < 18 && sock.readyState < 2; i++) await sleep(1000);
assert(sock.readyState >= 2);
// Node's browser-compatible client reports CLOSING as soon as a close frame arrives.
// Wrangler's tunnel can keep the underlying TCP connection open. No viewer may remain OPEN.
assert(ended.length === 4);
console.log(
  "PASS monitor-only projection, host usage isolation, logout, role change, disable, reassignment, unredeemed ticket denial and idle alarm expiry",
);
process.exit(0);
