"""Real queue, admission and role separation checks using synthetic node observations."""

import hashlib, base64, os, subprocess, concurrent.futures
from e2e import req, agent, adopt, prefix, role

h = prefix + "host"
k = agent(h, prefix, ["monitor", "discover", "upgrade", "deploy", "write", "read"])


def poll():
    return req("/agent/poll", {"protocol": 1}, k).get("task")


def discover(source="sha", status="ready", present=True):
    req("/hosts/" + h + "/tasks", {"op": "discover"})
    t = poll()
    items = (
        [
            {
                "id": "app",
                "kind": "package",
                "runtime": "systemd",
                "source": source,
                "version": "old",
                "ready": True,
                "recoverable": True,
            }
        ]
        if present
        else []
    )
    req(
        "/agent/result",
        {
            "protocol": 1,
            "id": t["id"],
            "result": {
                "ok": True,
                "data": {"engines": {"systemd": status}, "instances": items},
            },
        },
        k,
    )


def instance():
    return req("/hosts/" + h + "/instances")[0]


discover()
adopt(h, "app")
req("/hosts/" + h + "/tasks", {"op": "upgrade"}, status=403)
ci = role("reg", ["register"], scope="app/" + prefix)
review = role("review", ["approve"])
deploy = role("deploy", ["deploy", "approve"])
body = {
    "service": "app",
    "environment": prefix,
    "kind": "package",
    "arch": "aarch64",
    "os": "linux",
    "config": "base",
    "version": "test",
    "compatible": True,
}
policy = {
    "service": "app",
    "environment": prefix,
    "hosts": [h],
    "mode": "approval",
    "strategy": "pause",
}


def configure():
    req("/release-policies", policy, method="PUT")


configure()


def submit(name, actor=ci):
    r = req(
        "/artifacts",
        {**body, "event": name, "digest": hashlib.sha256(name.encode()).hexdigest()},
        actor,
    )
    assert r["state"] == "pending"
    assert any(v["id"] == r["artifact"] for v in req("/artifacts", key=deploy))
    return "/releases/" + str(r["id"]) + "/decisions"


def decide(path, action, actor, status=200):
    return req(path, {"action": action}, actor, status=status)


full = role("full", ["register", "deploy", "approve"])
old = submit("previous", full)
new = submit("newer", full)
decide(new, "approve", review)
decide(old, "approve", review, 409)
decide(old, "reject", review)
current = poll()
req(
    "/agent/result",
    {
        "protocol": 1,
        "id": current["id"],
        "result": {
            "ok": True,
            "data": {"healthy": True, "version": current["args"]["info"]["digest"]},
        },
    },
    k,
)
manual = {**policy, "mode": "manual"}
req("/release-policies", manual, method="PUT")
event = {**body, "event": "manual", "digest": "a" * 64}
registered = req("/artifacts", event, ci)
assert registered == req("/artifacts", event, ci)
req("/artifacts", {**event, "config": "other"}, ci, status=409)
assert poll() is None
launched = req("/releases", {"artifact": registered["artifact"]}, deploy)
assert launched["state"] == "running"
current = poll()
req(
    "/agent/result",
    {
        "protocol": 1,
        "id": current["id"],
        "result": {"ok": True, "data": {"healthy": True, "version": "a" * 64}},
    },
    k,
)
configure()
print(
    "PASS newer execution supersedes stale approval, manual CI idempotency, conflict and deployment"
)
path = submit("one", full)
decide(path, "approve", full, 403)
configure()
decide(path, "approve", review, 409)
decide(path, "reject", review)
path = submit("split")
assert decide(path, "approve", review)["state"] == "approved" and poll() is None
assert decide(path, "start", deploy)["state"] == "running"
req("/roles", {"name": prefix + "review", "permissions": [], "groups": [prefix]})
assert poll() is None
decide(path, "abort", deploy)
print(
    "PASS ordinary upgrade refused, scoped CI, artifact visibility, no self approval, stale policy, executor split and approver revoked"
)
cfg = {
    "host": h,
    "path": "a",
    "mode": "write",
    "service": "app",
    "size": 256 * 131072,
    "sha256": "a" * 64,
    "version": "",
}
info = req("/transfers", cfg)
url = "/transfers/" + info["transfer"]
rev = req("/hosts/" + h)["rev"]
req("/alert-rules", {"host": h, "rules": {"failures": 2}}, method="PUT")
assert req("/hosts/" + h)["rev"] == rev and req(url)["meta"]["state"] == "open"
block = bytes(131072)
part = {
    "body": base64.b64encode(block).decode(),
    "sha256": hashlib.sha256(block).hexdigest(),
}


def put(n):
    try:
        req(url + "/parts/" + str(n), part, method="PUT")
    except AssertionError as exc:
        if exc.args[0][1] != 429:
            raise
        return False
    return True


with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    count = sum(pool.map(put, range(132)))
assert count == 128, count
req(url + "/cancel", {})
assert poll() is None
db = os.environ["LAB_DB"]
assert db.startswith("hub-lab-layer-")


def scalar(sql):
    return subprocess.check_output(
        [
            "docker",
            "--context",
            os.environ.get("LAB_CONTEXT", "desktop-linux"),
            "exec",
            db,
            "psql",
            "-XAtc",
            sql,
            "-U",
            "postgres",
            "-d",
            "hub",
        ],
        text=True,
    ).strip()


assert (
    scalar(
        f"select count(*) from tasks where host='{h}' and op='file_stage' and (args<>'{{}}' or result is not null or state<>'cancelled')"
    )
    == "0"
)
assert (
    scalar(
        "select count(*) from pg_stat_activity where datname='hub' and backend_type='client backend' and pid<>pg_backend_pid() and usename<>'hub_app'"
    )
    == "0"
)
assert (
    scalar(
        "select not rolsuper and not rolcreatedb and not rolcreaterole and not has_table_privilege('hub_app','audit','DELETE') and not has_table_privilege('hub_app','_sqlx_migrations','SELECT') from pg_roles where rolname='hub_app'"
    )
    == "t"
)
print(
    "PASS hub_app only, migration and audit denied, rule revision isolated, 8 writers 128 admitted / 4 refused, cancelled bodies gone"
)
preview = req("/instances/app/adoption-preview", {"host": h})
req(
    "/instances/app/adoptions",
    {"host": h, "adopted": False, "fingerprint": preview["fingerprint"]},
)
assert not instance()["adopted"]
adopt(h, "app")
discover("updated")
assert not instance()["adopted"]
adopt(h, "app")
discover(status="unavailable", present=False)
assert instance()["adopted"]
discover(present=False)
gone = instance()
assert not gone["adopted"] and gone["info"]["status"] == "disappeared"
print(
    "PASS unmanage, binding drift, offline engine conservative retention and confirmed disappearance"
)
