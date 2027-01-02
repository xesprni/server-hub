"""In-place upgrade of an isolated copy of the preceding release. No external databases."""

from isolated import local_pg, run_app
from urllib.parse import urlsplit
from pathlib import Path
import os, subprocess, sys, secrets

docker, url = local_pg()
base = Path(sys.argv[1]).resolve()
latest = Path("target/debug/hub-api").resolve()
automatic = sys.argv[2:] in (["--automatic"], ["--prior-workspace"])
expected = "21" if sys.argv[2:] == ["--prior-workspace"] else "19"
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
    env = {
        "PATH": os.environ["PATH"],
        "DATABASE_URL": url[:-3] + db,
        "BOOTSTRAP_DATABASE_URL": owner[:-3] + db,
        "BOOTSTRAP_KEY": os.environ["BOOTSTRAP_KEY"],
    }
    if exe == base and not automatic:
        # The archived binary predates separate bootstrap and runtime URLs.
        env["DATABASE_URL"] = env.pop("BOOTSTRAP_DATABASE_URL")
    subprocess.run([exe, "migrate"], check=True, env=env)
    if exe == base and not automatic:
        # Reproduce only the historical grants in this new scratch database.
        sql(
            "GRANT SELECT,INSERT,UPDATE,DELETE ON ALL TABLES IN SCHEMA public TO hub_app;"
            "GRANT USAGE,SELECT ON ALL SEQUENCES IN SCHEMA public TO hub_app;"
            "REVOKE ALL ON _sqlx_migrations FROM hub_app; REVOKE UPDATE,DELETE ON audit FROM hub_app"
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
source_count = sql("select count(*) from _sqlx_migrations")
assert source_count == expected if automatic else source_count in {"12", "15", "16"}
key, report, sub = run_app(db, seed, base)
original = snapshot()
history = "SELECT version,checksum,installed_on,execution_time FROM _sqlx_migrations ORDER BY version"
before = sql(history).splitlines()
if automatic:
    portal_history = history.replace("FROM _sqlx", "FROM portal._sqlx")
    previous = sql(portal_history)
    assert len(previous.splitlines()) == 32
migrate(latest)
migrate(latest)
assert sql("select count(*) from _sqlx_migrations") == "23"
assert sql(history).splitlines()[: len(before)] == before
assert sql("select count(*) from portal._sqlx_migrations") == "32"
assert snapshot() == original
if automatic:
    assert sql(portal_history) == previous
    assert sql("SELECT count(*) FROM node_group_roster") == "1"


def check():
    import lab

    lab.hub = os.environ["TEST_HUB"]
    assert lab.req("/agent/poll", {"protocol": 1}, key)["task"]["op"] == "summary"
    assert lab.req("/api/server/report", report, None)["duplicate"]
    assert lab.req("/api/subscriptions/" + str(sub["id"]))["used_bytes"] == 444
    assert lab.req("/api/node-groups")["items"][0]["total_count"] == 1
    assert lab.req("/subscriptions/" + str(sub["id"]))["up"] == 123
    assert lab.req(sub["link"], None, None, raw=True)


run_app(db, check, latest)
assert snapshot() == original
print(
    f"PASS migrations {source_count} -> 23 -> 23, upgraded and retained the same identity, task, subscription link, 444 bytes and one report via hub_app"
)
