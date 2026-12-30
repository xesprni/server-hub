"""Count top-level database round trips on an isolated, otherwise idle PG lab.
The deltas require no statistics resets and exclude the counter query itself.
"""

import os
import subprocess
import time

from e2e import adopt, agent, prefix, req

db = os.environ["LAB_DB"]
assert db.startswith("hub-lab-layer-")


def count():
    sql = """select coalesce(sum(calls),0)::bigint from pg_stat_statements where
      dbid=(select oid from pg_database where datname=current_database())
      and toplevel and query not ilike '%pg_stat_statements%'
      and userid=(select oid from pg_roles where rolname='hub_app')
      and query not like '%WHERE "tasks"."release" IS NOT NULL%AND "tasks"."deadline" <=%FOR UPDATE' and
      query !~* '^(BEGIN|COMMIT|ROLLBACK|SET |SAVEPOINT|RELEASE |DEALLOCATE|DISCARD )'"""
    return int(
        subprocess.check_output(
            [
                "docker",
                "--context",
                os.environ.get("LAB_CONTEXT", "desktop-linux"),
                "exec",
                db,
                "psql",
                "-XAt",
                "-U",
                "postgres",
                "-d",
                "hub",
                "-c",
                sql,
            ]
        )
    )


def measured(fn):
    before = count()
    start = time.perf_counter()
    fn()
    elapsed = (time.perf_counter() - start) * 1000
    return count() - before, round(elapsed, 2)


hosts = []
keys = []
for i in range(30):
    h = f"{prefix}h{i}"
    hosts.append(h)
    keys.append(agent(h, prefix, ["deploy", "discover"]))
single = {}
for n in (1, 30):

    def inventory(i, size):
        k = keys[i]
        req("/hosts/" + hosts[i] + "/tasks", {"op": "discover"})
        t = req("/agent/poll", {"protocol": 1}, k)["task"]
        instances = [
            {
                "id": f"svc{j}",
                "source": "private",
                "version": "old",
                "kind": "package",
                "recoverable": True,
                "ready": True,
            }
            for j in range(size)
        ]
        payload = {
            "protocol": 1,
            "id": t["id"],
            "result": {"ok": True, "data": {"instances": instances, "engines": {}}},
        }
        return lambda: req("/agent/result", payload, k)

    receive = inventory(n - 1, n)
    cost = measured(receive)
    for i in range(0 if n == 1 else 1, n):
        if i != n - 1:
            inventory(i, 1)()
        adopt(hosts[i], "svc0")
    env = prefix + str(n)
    scope = {"service": "svc0", "environment": env}
    settings = {**scope, "mode": "manual", "strategy": "pause", "hosts": hosts[:n]}
    configure = measured(
        lambda settings=settings: req("/release-policies", settings, method="PUT")
    )
    art = req(
        "/artifacts",
        {
            **scope,
            "version": "new",
            "kind": "package",
            "config": "base",
            "digest": "e" * 64,
            "event": env,
            "compatible": True,
            "arch": "aarch64",
            "os": "linux",
        },
    )

    def preview(art=art, n=n):
        plan = req("/releases/preview", {"artifact": art["artifact"]})
        assert [x["host"] for x in plan["targets"]] == hosts[:n]

    previews = measured(preview)
    for label, (calls, ms) in [
        ("inventory", cost),
        ("configure", configure),
        ("preview", previews),
    ]:
        print(label, n, "statements", calls, "latency_ms", ms)
        if n == 1:
            single[label] = calls
        elif not os.environ.get("PROFILE_BASELINE"):
            assert 0 < calls <= single[label] + 1, (label, single[label], calls)
