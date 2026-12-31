"""In-place upgrade of an isolated copy of the preceding release. No external databases."""

from isolated import local_pg, run_app
from urllib.parse import urlsplit
from pathlib import Path
import os, subprocess, sys, secrets

docker, url = local_pg()
base = Path(sys.argv[1]).resolve()
latest = Path("target/debug/hub-api").resolve()
owner = os.environ["LAB_OWNER_URL"]
assert (
    urlsplit(owner).hostname == "127.0.0.1"
    and urlsplit(owner).port == urlsplit(url).port
    and urlsplit(owner).username == "postgres"
    and owner.endswith("/hub")
    and not urlsplit(owner).query
)
db = "restore_" + str(secrets.randbelow(900000000) + 100000000)
subprocess.run(docker + ["createdb", "-U", "postgres", db], check=True)
print(db)


def sql(q):
    return subprocess.check_output(
        docker
        + [
            "psql",
            "-XAt",
            "-U",
            "postgres",
            "-d",
            db,
            "-v",
            "ON_ERROR_STOP=1",
            "-c",
            q,
        ],
        text=True,
    ).strip()


def migrate(exe):
    subprocess.run(
        [exe, "migrate"],
        check=True,
        env={
            "PATH": os.environ["PATH"],
            "DATABASE_URL": owner[:-3] + db,
            "BOOTSTRAP_KEY": os.environ["BOOTSTRAP_KEY"],
        },
    )
    grants = Path("deploy/runtime.sql").read_text().split("GRANT USAGE ON SCHEMA", 1)[1]
    subprocess.run(
        docker[:-1]
        + [
            "-i",
            docker[-1],
            "psql",
            "-Xq",
            "-U",
            "postgres",
            "-d",
            db,
            "-v",
            "ON_ERROR_STOP=1",
        ],
        input=("BEGIN; GRANT USAGE ON SCHEMA" + grants).encode(),
        check=True,
    )


def seed():
    from lab import req, agent, prefix

    key = agent(prefix, prefix, ["monitor"])
    req("/hosts/" + prefix + "/tasks", {"op": "summary"})
    n = req(
        "/nodes", {"name": prefix, "address": "127.0.0.1", "port": 30201, "grp": prefix}
    )
    sub = req("/subscriptions", {"name": prefix, "nodes": [n["id"]]})
    report = {
        "node_id": n["id"],
        "token": n["key"],
        "event": "prior",
        "traffic": {str(sub["id"]): [123, 321]},
    }
    assert not req("/api/server/report", report, None)["duplicate"]
    return key, report, sub


def snapshot():
    return sql(
        """select (select count(*) from principals),(select count(*) from hosts),(select count(*) from tasks),(select count(*) from nodes),(select count(*) from reports),(select sum(up+down) from usage),(select count(*) from subscriptions)"""
    )


migrate(base)
source_count=sql("select count(*) from _sqlx_migrations")
assert source_count in {"12","15","16"}
key, report, sub = run_app(db, seed, base)
original = snapshot()
migrate(latest)
migrate(latest)
assert sql("select count(*) from _sqlx_migrations") == "16"
assert snapshot() == original


def check():
    import lab

    lab.hub = os.environ["TEST_HUB"]
    assert lab.req("/agent/poll", {"protocol": 1}, key)["task"]["op"] == "summary"
    assert lab.req("/api/server/report", report, None)["duplicate"]
    assert lab.req("/subscriptions/" + str(sub["id"]))["up"] == 123
    assert lab.req(sub["link"], None, None, raw=True)


run_app(db, check, latest)
assert snapshot() == original
print(
    f"PASS migrations {source_count} -> 16 -> 16, upgraded and retained the same identity, task, subscription link, 444 bytes and one report via hub_app"
)
