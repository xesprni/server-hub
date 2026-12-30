import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const base = process.env.MONITOR_URL,
  key = process.env.CONTROL_KEY;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(base));
async function post(route, data, token = key, code = 200) {
  const r = await fetch(base + "/" + route, {
    method: "POST",
    redirect: "error",
    headers: { Authorization: "Bearer " + token },
    body: JSON.stringify(data),
  });
  assert.equal(r.status, code, route);
  if (r.ok) return r.json();
}
const token = randomUUID(),
  digest = createHash("sha256").update(token).digest("hex"),
  prefix = "cost" + randomUUID().slice(0, 6);
const now = () => Math.floor(Date.now() / 1000);
const lab = (v) => post("usage", { lab: v, host: prefix + "0" });
const fleet = Array.from({ length: 30 }, (_, n) => ({
  host: prefix + n,
  digest,
  probes: n < 3 ? Array.from({ length: 10 }, (_, j) => "probe" + j) : [],
  region: "r" + n,
  rules: { failures: 2, channels: [], offline: 180 },
}));
await post("configure", { changes: fleet });
console.log("D1 statements", JSON.stringify(await lab("profile")));
await lab("reset");
const start = performance.now();
for (let seq = 1; seq <= 5; seq++)
  await Promise.all(
    fleet.map(({ host, probes }) =>
      post(
        "sample",
        {
          host,
          seq,
          at: now(),
          samples: ["host", ...probes].map((source) => ({
            source,
            value: 5,
            ok: true,
            bytes: 17,
          })),
        },
        token,
      ),
    ),
  );
const actual = await lab("stats");
console.log(
  "30x5 real local rounds",
  Math.round(performance.now() - start),
  "ms",
  actual,
);
assert.equal(actual.write, 150);
assert(actual.max <= 2);
const baseline = await post("usage", { host: prefix + "0", global: true });
console.log(
  "forecast",
  baseline.streams,
  baseline.frames,
  baseline.estimatedRollingWrites,
  baseline.checkpointWrites,
);
assert.equal(baseline.frames, 8640);
assert.equal(baseline.estimatedRollingWrites, 34560);
await lab("age");
await lab("offline");
const rows = await post("history", {
  hosts: fleet.map((h) => h.host),
  from: now() - 3600,
  until: now() + 1,
});
assert.equal(rows.length, 60);
assert(rows.every((r) => r.n === 5 && r.bytes === 85));
console.log(
  "PASS 60 series -> 30 durable frames -> 60 history rows, bounded checkpoint writes",
  await lab("stats"),
);
await lab("forceBudget");
const limited = await post(
  "sample",
  {
    host: prefix + "0",
    seq: 6,
    at: now(),
    samples: [{ source: "host", value: 1 }],
  },
  token,
);
assert(limited.interval >= 60);
await post(
  "sample",
  {
    host: prefix + "0",
    seq: 7,
    at: now(),
    samples: [{ source: "host", value: 1 }],
  },
  token,
  429,
);
console.log(
  "PASS protected budget throttles additional high-rate samples",
  limited.interval,
);
const alias = prefix + "1";
const channels = [];
await post("configure", {
  host: alias,
  digest,
  rules: {
    channels,
    resources: [
      "rx",
      "tx",
      "gpu",
      "memory",
      "disk",
      "load",
      "connections",
      "processes",
    ],
    failures: 1,
  },
});
const samples = Array.from({ length: 40 }, (_, i) => ({
  source: i ? "site" + i : "host",
  value: 10,
  ok: false,
}));
samples[0].detail = {
  rx: 1,
  tx: 2,
  load: 1,
  ram: 1,
  memory: 2,
  disk: [{ free: 5, size: 6 }],
  system: { gpu: 1, connections: 1, processes: 1 },
};
await post("sample", { host: alias, seq: 6, at: now(), samples }, token);
assert((await lab("stats")).max <= 51);
console.log(
  "PASS 40+8 rich batch, actual maximum logical keys per write",
  (await lab("stats")).max,
);
