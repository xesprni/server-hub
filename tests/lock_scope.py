"""Use one SHARE blocker on a synthetic node and observe whether a concurrent read waits."""

import concurrent.futures, subprocess, time
from lab import req, prefix
from isolated import local_pg

docker, _ = local_pg()
n = req("/nodes", {"name": prefix, "port": 6111, "grp": prefix, "address": "127.0.0.1"})
s = req("/subscriptions", {"name": prefix, "nodes": [n["id"]]})
auth = {"node_id": n["id"], "token": n["key"]}
event = {**auth, "event": "one", "traffic": {str(s["id"]): [21, 23]}}
assert not req("/api/server/report", event, None)["duplicate"]


def query(statement):
    return subprocess.check_output(
        docker + ["psql", "-XAtc", statement, "-U", "postgres", "-d", "hub"], text=True
    ).strip()


def request(k):
    if k == "duplicate":
        return req("/api/server/report", event, None)["duplicate"]
    return bool(
        req(
            "/api/server/" + k + "?node_id=" + str(n["id"]) + "&token=" + n["key"],
            key=None,
        )
    )


with concurrent.futures.ThreadPoolExecutor(5) as pool:
    held = pool.submit(
        query,
        f"begin;select id from nodes where id={n['id']} for share;select pg_sleep(2);commit",
    )
    time.sleep(0.3)
    futures = [pool.submit(request, k) for k in ["user", "config", "duplicate"]]
    time.sleep(0.45)
    waiting = query(
        "select count(*) from pg_stat_activity where datname='hub' and usename='hub_app' and wait_event_type='Lock'"
    )
    complete = sum(f.done() for f in futures)
    print("shared blocker: completed", complete, "waiting", waiting)
    assert all(f.result() for f in futures)
    held.result()
    assert complete == 3 and waiting == "0"
print(
    "PASS existing reported traffic unchanged and reads compatible with shared row lock"
)
