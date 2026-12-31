import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
const { CONTROL_KEY, MONITOR_URL } = process.env;
assert(MONITOR_URL.startsWith("http://127.0.0.1:"));
const alerts = [];
const { estimate } = await import("../monitor-worker/sampling/resources.js");
const estimate30 = estimate(
  Array.from({ length: 30 }, (_, i) => ({
    probes: i < 3 ? Array.from({ length: 10 }, (_, n) => "probe" + n) : [],
  })),
  300,
  {},
);
assert.equal(estimate30.records, 17280);
assert.equal(estimate30.estimatedRollingWrites, 34560);
assert.equal(estimate30.checkpointWrites, 57888);
assert.equal(estimate30.cleanupAttempts, 288);
assert.equal(estimate30.alarmRequests, 5760);
assert.equal(estimate30.level, "normal");
assert.equal(estimate30.durationLevel, "warning");
const server = createServer((req, res) => {
  let text = "";
  req.on("data", (b) => (text += b));
  req.on("end", () => {
    if (req.url === "/telegram") {
      res.end(JSON.stringify({ ok: true }));
      return;
    }
    alerts.push(JSON.parse(text));
    res.end("ok");
  });
});
server.listen(19819, "127.0.0.1");
const host = "sim" + randomUUID().slice(0, 8);
const post = async (path, data, key = CONTROL_KEY, status = 200) => {
  const res = await fetch(MONITOR_URL + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + key },
    body: JSON.stringify(data),
  });
  assert.equal(res.status, status, path + " " + res.status);
  if (status === 200) return res.json();
};
const key = randomUUID();
const digest = createHash("sha256").update(key).digest("hex");
const now = () => Math.floor(Date.now() / 1000);
let seq = 0;
const sample = (i, ok = true) => ({
  host: host + i,
  at: now(),
  seq: ++seq,
  samples: [
    { source: "host", value: 25, bytes: 100 },
    ...(i < 3
      ? Array.from({ length: 10 }, (_, j) => ({
          source: host + "site" + j,
          value: 6,
          ok: j > 0 || ok,
        }))
      : []),
  ],
});
await post("/v1/sample", sample(0), key, 404);
await post("/api/v2/history", { host }, key, 404);
for (let i = 0; i < 30; i++)
  await post("/configure", {
    host: host + i,
    digest,
    region: "zone" + i,
    rules: { failures: 3, offline: 900 },
  });
await post("/sample", sample(0), "invalid", 401);
const input = sample(0);
assert.equal((await post("/sample", input, key)).interval, 60);
await post("/sample", input, key, 409);
const ticket = await post("/ticket", { host: host + "0" });
const ws = new WebSocket(
  MONITOR_URL.replace("http", "ws") + "/live?ticket=" + ticket.ticket,
);
await new Promise((resolve, reject) => {
  ws.onopen = resolve;
  ws.onerror = () => reject(new Error("live failed"));
});
const other = await post("/ticket", { host: host + "0" });
const ws2 = new WebSocket(
  MONITOR_URL.replace("http", "ws") + "/live?ticket=" + other.ticket,
);
await new Promise((resolve, reject) => {
  ws2.onopen = resolve;
  ws2.onerror = () => reject(new Error("second viewer failed"));
});
const second = new Promise(
  (resolve) => (ws2.onmessage = (m) => resolve(JSON.parse(m.data))),
);
const live = new Promise(
  (resolve) => (ws.onmessage = (m) => resolve(JSON.parse(m.data))),
);
assert.equal((await post("/sample", sample(0), key)).interval, 2);
assert.equal((await live).host, host + "0");
assert.equal((await second).seq, (await live).seq);
ws.close();
await sleep(200);
assert.equal((await post("/sample", sample(0), key)).interval, 2);
ws2.close();
await sleep(500);
const start = performance.now();
const results = await Promise.all(
  Array.from({ length: 30 }, (_, i) => post("/sample", sample(i), key)),
);
assert.equal(results[0].interval, 60);
console.log(
  "PASS 30 agents + 3x10 probes, ms",
  Math.round(performance.now() - start),
  "sampling 60/2/60",
);
for (let i = 0; i < 2; i++)
  for (let j = 0; j < 4; j++) await post("/sample", sample(i, false), key);
for (let i = 0; i < 2; i++) await post("/sample", sample(i, true), key);
await sleep(1000);
const events = alerts.filter((e) => e.source === host + "site0");
console.log(
  "webhooks",
  events.map((x) => x.status),
);
assert.deepEqual(
  events.map((x) => x.status),
  ["regional", "multi", "recovered", "recovered"],
);
console.log(
  "PASS worker, alert threshold, escalation, recovery and local independent webhook",
  new Date(),
);
// Missing observations never constitute a second failing region.
const silent = host + "quiet";
await post("/configure", {
  host: silent,
  digest,
  region: "west",
  probes: [host + "solo", host + "regional"],
  rules: { offline: 5, channels: ["webhook"] },
});
for (const peer of ["east", "north"])
  await post("/configure", {
    host: host + peer,
    digest,
    region: peer,
    probes: [host + "regional"],
    rules: { offline: 900 },
  });
const until = Date.now() + 23000;
while (
  Date.now() < until &&
  !(
    alerts.some((e) => e.host === silent && e.status === "offline") &&
    alerts.some((e) => e.host === silent && e.status === "interrupted")
  )
)
  await sleep(500);
assert(alerts.some((e) => e.host === silent && e.status === "offline"));
assert(
  alerts.some(
    (e) =>
      e.host === silent &&
      e.status === "interrupted" &&
      e.source === host + "solo",
  ),
);
for (const [peer, ok] of [
  ["east", true],
  ["north", false],
]) {
  const id = host + peer;
  await post("/configure", {
    host: id,
    digest,
    region: peer,
    probes: [host + "regional"],
    rules: { failures: 1, offline: 900, channels: ["webhook"] },
  });
  await post(
    "/sample",
    {
      host: id,
      seq: 1,
      at: now(),
      samples: [{ source: host + "regional", ok, value: ok ? 2 : null }],
    },
    key,
  );
}
await sleep(500);
const regional = alerts.find(
  (e) => e.source === host + "regional" && e.host === host + "north",
);
assert.equal(regional.status, "regional");
assert.equal(regional.points, 3);
console.log(
  "PASS single interruption and three regions (one offline, one healthy, one timeout), no false escalation",
);
await post(
  "/sample",
  { host: silent, seq: 1, at: now(), samples: [{ source: "host", value: 1 }] },
  key,
);
await sleep(800);
assert.deepEqual(
  alerts
    .filter((e) => e.host === silent && e.source === "offline")
    .map((e) => e.status),
  ["offline", "recovered"],
);
const quietEvents = () =>
  alerts
    .filter((e) => e.host === silent && e.source === host + "solo")
    .map((e) => e.status);
assert.deepEqual(quietEvents(), ["interrupted"]);
await post(
  "/sample",
  {
    host: silent,
    seq: 2,
    at: now(),
    samples: [{ source: host + "solo", value: 1, ok: true }],
  },
  key,
);
await sleep(700);
assert.deepEqual(quietEvents(), ["interrupted", "recovered"]);
await post("/configure", { host: silent, digest: null });
await post(
  "/sample",
  { host: silent, seq: 2, at: now(), samples: [{ source: "host", value: 2 }] },
  key,
  401,
);
console.log(
  "PASS two viewers, real alarm clock, offline, recovery and monitor credential revocation",
);
server.close();
