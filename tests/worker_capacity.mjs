// Follow worker_budget.mjs on the same isolated store containing exactly 30 hosts.
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
const { CONTROL_KEY: key, MONITOR_URL: root } = process.env;
assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(root));
const name = "cap" + randomUUID().slice(0, 10),
  token = randomUUID(),
  digest = createHash("sha256").update(token).digest("hex");
async function post(path, data, expected = 200, secret = key) {
  const r = await fetch(root + path, {
    method: "POST",
    headers: { Authorization: "Bearer " + secret },
    body: JSON.stringify(data),
    redirect: "error",
  });
  assert.equal(r.status, expected, path);
  if (expected === 200) return r.json();
}
const values = Array.from({ length: 71 }, (_, i) => ({
  host: name + i,
  digest,
  revision: 1,
  rules: { offline: 1800, channels: [] },
}));
for (let n = 0; n < 70; n += 25)
  await post("/configure", { changes: values.slice(n, Math.min(n + 25, 70)) });
await post("/configure", values[70], 429);
const first = await post("/usage", { host: name + "0", global: true });
assert.equal(first.level, "critical");
assert(first.effectiveWindow > 300);
await post("/configure", { host: name + "0", digest: null, revision: 2 });
await post("/configure", values[70]);
const sample = {
  host: name + "70",
  seq: 1,
  at: Math.floor(Date.now() / 1000),
  samples: [{ source: "host", value: 1 }],
};
const result = await post("/sample", sample, 200, token);
assert(result.interval >= 144);
await post("/sample", { ...sample, host: name + "0" }, 401, token);
console.log(
  "PASS fleet ceiling 429, revoke under pressure, old identity 401, replacement admitted; actual interval and window",
  result.interval,
  first.effectiveWindow,
);
