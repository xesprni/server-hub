import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
const { TEST_HUB: root = "http://127.0.0.1:19818", BOOTSTRAP_KEY: admin } =
  process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(root));
const group = "perm" + randomUUID();
async function call(path, data, credential = admin, status = 200, method) {
  const res = await fetch(root + path, {
    body: data ? JSON.stringify(data) : undefined,
    method: method ?? (data ? "POST" : "GET"),
    headers: { Authorization: "Bearer " + credential },
    redirect: "error",
  });
  assert.equal(res.status, status, path.split("?")[0] + " " + res.status);
  if (status === 200) return res.json();
}
async function create(s, grp = group) {
  const name = group + s;
  await call("/roles", { name, permissions: ["nodes"], groups: [grp] });
  return (await call("/grants", { name, role: name })).key;
}
const owner = await create("a"),
  other = await create("b"),
  unrelated = await create("c", group + "c");
const machine = await call("/machines", { grp: group }, owner);
const opts = {
  grp: group,
  name: group,
  port: 443,
  address: "::1",
  machine: machine.id,
};
for (const denied of [other, unrelated])
  await call("/nodes", opts, denied, 403);
await call("/nodes", { ...opts, grp: group + "c", machine: null }, owner, 403);
const node = await call("/nodes", opts, owner);
const sub = await call("/subscriptions", { name: group, nodes: [node.id] });
const path = "/nodes/" + node.id,
  mp = "/machines/" + machine.id;
await call(path, { port: 8080 }, other, 403, "PATCH");
await call(mp + "/rotate-key", {}, other, 403);
assert(!(await call("/machines", null, other)).length);
assert.equal((await call("/nodes", null, unrelated)).length, 0);
const list = await call("/machines", null, owner);
assert.equal(list[0].id, machine.id);
assert(!list[0].key && !list[0].secret);
const user = (key, expected = 200) =>
  call(
    "/api/server/user?" + new URLSearchParams({ node_id: node.id, token: key }),
    null,
    admin,
    expected,
  );
async function socket(auth) {
  const events = [];
  const ws = new WebSocket(
    root.replace("http", "ws") + "/api/server/ws?" + new URLSearchParams(auth),
  );
  ws.onmessage = ({ data }) => events.push(JSON.parse(data));
  const wait = async (fn) => {
    for (let i = 0; i < 100; i++) {
      if (fn()) return;
      await pause(100);
    }
    throw Error("snapshot timeout");
  };
  await wait(() => events.some((e) => e.event === "sync.users"));
  return {
    events,
    closed: () => wait(() => ws.readyState >= 2),
    empty: () =>
      wait(() =>
        events.some((e) => e.event === "sync.nodes" && !e.data.nodes.length),
      ),
  };
}
const machineAuth = { machine_id: machine.id, token: machine.key },
  auth = { node_id: node.id, token: node.key };
const client = await socket(auth),
  fleet = await socket(machineAuth);
await call(path, { enabled: false }, owner, 200, "PATCH");
await Promise.all([client.closed(), fleet.empty()]);
await user(node.key, 401);
await call(
  "/api/server/report",
  { ...auth, traffic: { [sub.id]: [12, 22] } },
  admin,
  401,
);
assert.equal((await call("/subscriptions/" + sub.id)).up, 0);
assert.deepEqual(
  (await call("/api/server/machine/nodes", machineAuth)).nodes,
  [],
);
await call(path, { enabled: true }, owner, 200, "PATCH");
const direct = await socket(auth);
const changed = await call(path + "/rotate-key", {}, owner);
await direct.closed();
await user(node.key, 401);
await user(changed.key);
await call(
  "/api/server/UniProxy/push?" +
    new URLSearchParams({ ...machineAuth, node_id: node.id, event: group }),
  { [sub.id]: [5, 7] },
);
assert.equal((await call("/subscriptions/" + sub.id)).up, 5);
const rotated = await call(mp + "/rotate-key", {}, owner);
await fleet.closed();
await call("/api/server/machine/nodes", machineAuth, admin, 401);
await call(mp + "/revoke", {}, owner);
await call(
  "/api/server/machine/nodes",
  { ...machineAuth, token: rotated.key },
  admin,
  401,
);
await call(path + "/revoke", {}, owner);
await user(changed.key, 401);
assert.equal((await call("/nodes", null, owner))[0].online, false);
console.log(
  "PASS group and owner isolation, IPv6, machine empty snapshot, disabled billing denial, UniProxy machine, both WS disconnects and key rotation/revocation",
);
