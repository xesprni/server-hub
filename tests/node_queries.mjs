// Dedicated runner with an isolated PostgreSQL instance and control plane.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
const {
  LAB_DB,
  LAB_CONTEXT = "desktop-linux",
  LAB_DATABASE = "hub",
  TEST_HUB = "http://127.0.0.1:19818",
  BOOTSTRAP_KEY,
} = process.env;
assert(
  LAB_DB.startsWith("hub-lab-layer-") &&
    ["hub", "bench_orm"].includes(LAB_DATABASE),
);
assert(TEST_HUB.startsWith("http://127.0.0.1:"));
function count() {
  const sql = `select coalesce(sum(calls),0)::bigint from pg_stat_statements where
  dbid=(select oid from pg_database where datname=current_database()) and toplevel
  and query not ilike '%pg_stat_statements%'
      and userid=(select oid from pg_roles where rolname='hub_app')
      and query not like '%WHERE "tasks"."release" IS NOT NULL%AND "tasks"."deadline" <=%FOR UPDATE' and query !~* '^(BEGIN|COMMIT|ROLLBACK|SET |SAVEPOINT|RELEASE |DEALLOCATE|DISCARD )'`;
  return Number(
    execFileSync("docker", [
      "--context",
      LAB_CONTEXT,
      "exec",
      LAB_DB,
      "psql",
      "-XAt",
      "-U",
      "postgres",
      "-d",
      LAB_DATABASE,
      "-c",
      sql,
    ]),
  );
}
async function post(path, data, admin = true) {
  const r = await fetch(TEST_HUB + path, {
    method: "POST",
    body: JSON.stringify(data),
    redirect: "error",
    headers: {
      "Content-Type": "application/json",
      ...(admin ? { Authorization: "Bearer " + BOOTSTRAP_KEY } : {}),
    },
  });
  assert.equal(r.status, 200);
  return r.json();
}
const costs = [];
for (const n of [1, 30]) {
  const machine = await post("/machines", {});
  const ids = [],
    group = "ws" + randomUUID();
  const changes = {};
  let sender;
  for (let i = 0; i < n; i++) {
    sender = await post("/nodes", {
      name: group + "-" + i,
      address: "127.0.0.1",
      port: 20000 + i,
      grp: group,
      machine: machine.id,
    });
    ids.push(sender.id);
    const sub = await post("/subscriptions", {
      name: "scope",
      groups: [group],
    });
    changes[sub.id] = [10, 4];
  }
  const before = count();
  const stream = new WebSocket(
    TEST_HUB.replace("http", "ws") +
      "/api/server/ws?" +
      new URLSearchParams({ machine_id: machine.id, token: machine.key }),
  );
  await new Promise((resolve, reject) => {
    const pending = new Set(ids);
    const timer = setTimeout(() => reject(Error("no complete snapshot")), 7000);
    stream.onerror = () => reject(Error("websocket failed"));
    stream.onmessage = (e) => {
      const msg = JSON.parse(e.data);
      if (msg.event === "sync.users") {
        assert.equal(msg.data.users.length, n);
        pending.delete(msg.data.node_id);
        if (!pending.size) {
          clearTimeout(timer);
          stream.close();
          resolve();
        }
      }
    };
  });
  const after = count();
  await post(
    "/api/server/report",
    { event: group, traffic: changes, token: sender.key, node_id: sender.id },
    false,
  );
  const end = count();
  console.log(
    n,
    "nodes and subscriptions: WS snapshot",
    after - before,
    "queries; charge",
    end - after,
    "queries",
  );
  costs.push([after - before, end - after]);
}
assert(costs[0].every((x) => x > 0));
assert.deepEqual(costs[1], costs[0]);
