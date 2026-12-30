// Only use with a fresh local worker-lab.sh store.
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const { LAB_EDGE_DIR: dir, MONITOR_URL: url, CONTROL_KEY: key } = process.env;
assert(
  /^\.local\/[\w-]+$/.test(dir) && /^http:\/\/127\.0\.0\.1:\d+$/.test(url),
);
function local(args) {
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
      ...args,
      "--json",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] },
  );
  return JSON.parse(out);
}
const sql = (q) => local(["--command", q])[0].results;
const host = "old" + randomUUID().slice(0, 8),
  at = Math.floor(Date.now() / 1000) - 100;
const auth = randomUUID(),
  digest = createHash("sha256").update(auth).digest("hex");
async function post(route, v, code = 200) {
  const response = await fetch(url + "/" + route, {
    method: "POST",
    body: JSON.stringify(v),
    headers: { Authorization: "Bearer " + key },
    redirect: "error",
  });
  assert.equal(response.status, code);
  if (code === 200) return response.json();
}
assert.equal(sql("select count(*) n from incidents")[0].n, 0);
sql(`INSERT INTO metric_5m VALUES ('${host}','host',${at},5,25,7,100,0,'{}');
WITH RECURSIVE ids(i) AS(VALUES(1) UNION ALL SELECT i+1 FROM ids WHERE i<205)
INSERT INTO incidents SELECT 'old'||i,'${host}',${at},json_object('host','${host}','id','old'||i,'at',${at}),1 FROM ids;`);
const renewed = host + "new";
sql(`INSERT INTO incidents VALUES ('fixed','${renewed}',${at},json_object('host','${renewed}','id','fixed','at',${at},'generation',1),1);
INSERT INTO incident_feed(id,host,generation) VALUES('fixed','${renewed}',0)`);
const consumed = sql("select seq from incident_feed where id='fixed'")[0].seq;
local(["--file", "monitor-worker/schema.sql"]);
const data = await post("history", { host, from: at - 1, until: at + 1 });
assert.equal(data[0].bytes, 100);
await post("configure", {
  host,
  digest,
  generation: 0,
  revision: 1,
  rules: { offline: 1800 },
});
for (let i = 0; i < 10; i++) await post("usage", { host, lab: "offline" });
await post("configure", {
  host: renewed,
  digest,
  generation: 1,
  revision: 3,
  rules: { offline: 1800 },
});
const repaired = await post("incidents", { host: renewed, after: consumed });
assert.equal(repaired.events.length, 1);
assert.equal(repaired.events[0].generation, 1);
assert(repaired.cursor > consumed);
console.log(
  "PASS mislabelled legacy feed row republished above already consumed sequence",
);
const first = await post("incidents", { host, after: 0 });
assert.equal(first.events.length, 200);
assert(first.more);
await post("usage", { host, lab: "set", faults: ["incremental"] });
await post("incidents", { host, after: first.cursor }, 503);
await post("usage", { host, lab: "set", faults: [] });
const second = await post("incidents", { host, after: first.cursor });
assert.equal(second.events.length, 5);
assert.deepEqual(
  second,
  await post("incidents", { host, after: first.cursor }),
);
await post("usage", { host, lab: "past" });
const late = await post("incidents", { host, after: second.cursor });
assert.equal(late.events.length, 1);
assert(late.events[0].at < at);
assert.equal(
  (await post("incidents", { host, after: late.cursor })).events.length,
  0,
);
assert.equal(sql("select count(*) n from metric_5m where bytes=100")[0].n, 1);
console.log(
  "PASS additive D1 schema reapplied, legacy metric intact, 205 historical events 200+5, interrupted continuation, exact replay and late event delivered",
);
