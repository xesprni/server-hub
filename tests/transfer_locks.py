"""Hold a synthetic instance, enqueue unadopt then a part request. Never lock user data."""

from isolated import local_pg
from recovery_edges import setup, h, req
from lab import hub, admin, Request, urlopen, HTTPError
import subprocess, time, concurrent.futures, hashlib, json

docker, _ = local_pg()


def sql(stmt):
    return subprocess.check_output(
        docker
        + [
            "psql",
            "-XAtq",
            "-U",
            "postgres",
            "-d",
            "hub",
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            stmt,
        ],
        text=True,
    ).strip()


def deadlocks():
    return int(sql("select deadlocks from pg_stat_database where datname='hub'"))


def waiters(expected):
    for _ in range(15):
        if (
            int(
                sql(
                    "select count(*) from pg_stat_activity where datname='hub' and usename='hub_app' and wait_event_type='Lock'"
                )
            )
            >= expected
        ):
            return
        time.sleep(0.04)
    raise AssertionError("missing controlled contention")


def put(path, sha):
    try:
        return urlopen(
            Request(
                hub + path + "/parts/0",
                json.dumps({"body": "YQ==", "sha256": sha}).encode(),
                headers={
                    "Authorization": "Bearer " + admin,
                    "Content-Type": "application/json",
                },
                method="PUT",
            ),
            timeout=10,
        ).status
    except HTTPError as exc:
        return exc.code


setup()
sha = hashlib.sha256(b"a").hexdigest()
tid = req(
    "/transfers",
    {
        "host": h,
        "mode": "write",
        "service": "app",
        "path": "x",
        "size": 1,
        "version": "",
        "sha256": sha,
    },
)["transfer"]
path = "/transfers/" + tid
finger = req("/instances/app/adoption-preview", {"host": h})["fingerprint"]
before = deadlocks()
with concurrent.futures.ThreadPoolExecutor(3) as pool:
    hold = pool.submit(
        sql,
        f"BEGIN;SELECT id FROM instances WHERE host='{h}' AND id='app' FOR UPDATE;SELECT pg_sleep(2.5);COMMIT",
    )
    time.sleep(0.24)
    drop = pool.submit(
        req,
        "/instances/app/adoptions",
        {"host": h, "adopted": False, "fingerprint": finger},
    )
    waiters(1)
    part = pool.submit(put, path, sha)
    waiters(2)
    hold.result()
    code = part.result()
    print(
        "two lock waiters, PUT status", code, "PG deadlocks delta", deadlocks() - before
    )
    assert drop.result()["ok"] and code in (403, 409)
assert deadlocks() == before
assert sql(f"SELECT state FROM file_transfers WHERE host='{h}'") == "cancelled"
print("PASS no deadlock or live transfer after concurrent adoption removal")
