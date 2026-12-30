// Only on the dedicated, fresh Worker started by tests/worker-lab.sh.
import { execFileSync } from "node:child_process";
import { randomUUID, createHash } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import assert from "node:assert/strict";
const {
  LAB_EDGE_DIR: dir,
  CONTROL_KEY: key,
  MONITOR_URL: origin,
} = process.env;
assert(
  /^\.local\/[a-zA-Z0-9_-]+$/.test(dir) &&
    /^http:\/\/127\.0\.0\.1:\d+$/.test(origin),
);
function sql(command) {
  const out = execFileSync(
    "wrangler",
    [
      "d1",
      "execute",
      "hub-history",
      "--config",
      dir + "/wrangler.toml",
      "--persist-to",
      dir + "/store",
      "--local",
      "--command",
      command,
      "--json",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  return JSON.parse(out)[0].results;
}
const id = randomUUID(),
  now = Math.floor(Date.now() / 1000),
  old = now - 2 * 86400;
const count = () =>
  sql(
    "select (select count(*) from metric_5m)+(select count(*) from incidents)+(select count(*) from notification_deliveries) as n",
  )[0].n;
assert.equal(count(), 0, "must start with a fresh local D1");
sql(
  "insert into metric_5m(host,source,at,n) values ('lab','host'," +
    old +
    ",1); insert into incidents(id,host,at,data,delivered) values ('old','lab'," +
    old +
    ",'{}',1);insert into notification_deliveries(id,channel,sent) values ('old','webhook',1)",
);
assert.equal(count(), 3);
async function post(path, v) {
  const res = await fetch(origin + path, {
    method: "POST",
    body: JSON.stringify(v),
    headers: { Authorization: "Bearer " + key },
    redirect: "error",
  });
  assert.equal(res.status, 200);
  return res.json();
}
const next = await post("/settings", { retention: 1, window: 60, revision: 3 });
assert.equal(next.effective, (Math.floor(now / 3600) + 1) * 3600);
const previous = await post("/settings", {
  retention: 30,
  window: 300,
  revision: 2,
});
assert.deepEqual(next, previous);
await post("/configure", {
  host: id,
  region: "lab",
  digest: createHash("sha256").update(id).digest("hex"),
});
const usage = await post("/usage", { host: id });
assert.equal(usage.window, now < next.effective ? 300 : 60);
await delay(18000);
assert.equal(count(), 0);
console.log(
  "PASS actual alarm pruned old metric + incident + delivery, retention 1 day, stale settings rejected and UTC change scheduled",
);
