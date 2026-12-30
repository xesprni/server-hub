// Called once per alternating round. The owner observes counts outside this process.
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const { TEST_HUB: base, BOOTSTRAP_KEY: admin } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base));
async function request(path, data, control = true) {
  const response = await fetch(base + path, {
    redirect: "error",
    method: data ? "POST" : "GET",
    signal: AbortSignal.timeout(8000),
    headers: {
      "Content-Type": "application/json",
      ...(control ? { Authorization: "Bearer " + admin } : {}),
    },
    body: data ? JSON.stringify(data) : undefined,
  });
  assert.equal(response.status, 200);
  return response.json();
}
const group = "mix" + randomUUID(),
  machine = await request("/machines", {}),
  ids = [];
for (let i = 0; i < 30; i++) {
  const node = await request("/nodes", {
    name: group + i,
    grp: group,
    address: "127.0.0.1",
    port: 20770 + i,
    machine: machine.id,
  });
  ids.push(node.id);
}
const sub = await request("/subscriptions", { name: group, groups: [group] });
const ws = [],
  reports = [],
  auth = { machine_id: machine.id, token: machine.key };
function snapshot() {
  return new Promise((resolve, reject) => {
    const start = performance.now(),
      remaining = new Set(ids),
      configs = new Set();
    const client = new WebSocket(
      base.replace("http", "ws") +
        "/api/server/ws?" +
        new URLSearchParams(auth),
    );
    const timer = setTimeout(() => {
      client.close();
      reject(Error("incomplete machine snapshot"));
    }, 8000);
    client.onerror = () => reject(Error("socket failure"));
    client.onmessage = ({ data }) => {
      const msg = JSON.parse(data);
      if (msg.event === "sync.config") configs.add(msg.data.node_id);
      if (msg.event !== "sync.users" || !remaining.size) return;
      assert.equal(msg.data.users.length, 1);
      assert.equal(msg.data.users[0].id, sub.id);
      assert(remaining.delete(msg.data.node_id));
      if (!remaining.size) {
        assert.equal(configs.size, 30);
        ws.push(performance.now() - start);
        clearTimeout(timer);
        client.close();
        resolve();
      }
    };
  });
}
async function post(node_id, wave) {
  const t = performance.now();
  const r = await request(
    "/api/server/report",
    {
      ...auth,
      node_id,
      event: "wave" + Math.floor(wave / 2),
      traffic: { [sub.id]: [10, 4] },
    },
    false,
  );
  assert.equal(r.duplicate, Boolean(wave % 2));
  reports.push(performance.now() - t);
}
const start = performance.now();
for (let wave = 0; wave < 6; wave++)
  await Promise.all([
    ...Array.from({ length: 8 }, snapshot),
    ...ids.map((id) => post(id, wave)),
  ]);
const elapsed = (performance.now() - start) / 1000;
const total = await request("/subscriptions/" + sub.id);
assert.equal(total.up, 900);
assert.equal(total.down, 360);
function stats(items) {
  items.sort((a, b) => a - b);
  const percentile = (p) => items[Math.ceil(items.length * p) - 1];
  return [items.length / elapsed, percentile(0.5), percentile(0.95)].map((v) =>
    Number(v.toFixed(2)),
  );
}
console.log(
  JSON.stringify({
    machine: machine.id,
    ws: stats(ws),
    reports: stats(reports),
    rps: Number((228 / elapsed).toFixed(2)),
  }),
);
