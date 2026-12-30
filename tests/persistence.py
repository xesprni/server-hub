"""PostgreSQL state assertions against a dedicated local disposable Hub.
Exercise the public endpoints and inspect only synthetic records in the lab.
"""

import json
import os
import subprocess

from e2e import adopt, agent, prefix, req, role

db = os.environ["LAB_DB"]
assert db.startswith("hub-lab-layer-")


def scalar(query):
    return subprocess.check_output(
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
            query,
        ],
        text=True,
    ).strip()


def redacted(data):
    for field in (
        "enrollment",
        "secret",
        "monitor",
        "token",
        "credential",
        "applied_ids",
    ):
        assert field not in data, field


h = prefix + "receipt"
client = agent(h, prefix, ["discover", "deploy", "write", "read"])
initial = req("/hosts/" + h)
redacted(initial)
assert initial["registered"] and initial["id"] == h
task = req("/hosts/" + h + "/tasks", {"op": "discover"})
job = req("/agent/poll", {"protocol": 1}, client)["task"]
instance = {
    "id": "api",
    "ready": True,
    "source": "local",
    "version": "old",
    "kind": "package",
    "recoverable": True,
}
body = {
    "id": job["id"],
    "protocol": 1,
    "result": {
        "ok": True,
        "data": {"engines": {"test": "ready"}, "instances": [instance, instance]},
    },
}
# The service stages the receipt and audit before validating all instances.
req("/agent/result", body, client, status=400)
assert req(task["url"])["state"] == "sent"
assert scalar(f"select count(*) from instances where host='{h}'") == "0"
assert (
    scalar(
        f"select count(*) from audit where action='discover' and target='{h}/{job['id']}'"
    )
    == "0"
)
body["result"]["data"]["instances"] = [instance]
req("/agent/result", body, client)
req("/agent/result", body, client)
assert (
    scalar(
        f"select count(*) from audit where action='discover' and target='{h}/{job['id']}'"
    )
    == "1"
)
adopt(h, "api")
print("PASS receipt and audit rollback, retry once, API projection")

scope = {"service": "api", "environment": prefix}
req(
    "/release-policies",
    {**scope, "hosts": [h], "mode": "auto", "strategy": "pause"},
    method="PUT",
)
asset = {
    **scope,
    "event": prefix,
    "kind": "package",
    "version": "new",
    "digest": "a" * 64,
    "config": "base",
    "os": "linux",
    "arch": "x86_64",
    "compatible": True,
}
denied = req("/artifacts", asset, status=409)
assert "incompatible target" in json.loads(denied)["error"]
assert scalar(f"select count(*) from artifacts where event='{prefix}'") == "0"
assert scalar(f"select count(*) from releases where scope='api/{prefix}'") == "0"
assert scalar(f"select count(*) from locks where host='{h}'") == "0"
asset["arch"] = "aarch64"
release = req("/artifacts", asset)
assert req("/artifacts", asset) == release
# A second event conflicts with the lock held by the first release. All changes revert.
other = {**asset, "event": prefix + "other"}
error = req("/artifacts", other, status=409)
assert json.loads(error) == {"error": "state changed, refresh and retry"}
assert scalar(f"select count(*) from artifacts where event='{other['event']}'") == "0"
assert scalar(f"select count(*) from releases where scope='api/{prefix}'") == "1"
assert scalar(f"select count(*) from tasks where host='{h}' and op='deploy'") == "1"
assert scalar(f"select count(*) from locks where host='{h}'") == "1"
print(
    "PASS failed preflight and real unique-key rollback across artifact/release/locks/tasks"
)

node = req(
    "/nodes", {"name": prefix, "address": "127.0.0.1", "port": 11888, "grp": prefix}
)
sub = req("/subscriptions", {"name": "meter", "nodes": [node["id"]]})
other = req("/subscriptions", {"name": "excluded", "nodes": []})
payload = {
    "event": "idem",
    "node_id": node["id"],
    "token": node["key"],
    "traffic": {str(sub["id"]): [1, 2], str(other["id"]): [3, 4]},
    "metrics": {"kernel_status": True, "hub_users": [sub["id"]]},
}
req("/api/server/report", payload, key=None, status=403)
assert scalar(f"select count(*) from reports where node={node['id']}") == "0"
assert scalar(f"select ack_at is null from nodes where id={node['id']}") == "t"
del payload["traffic"][str(other["id"])]
assert not req("/api/server/report", payload, key=None)["duplicate"]
assert req("/api/server/report", payload, key=None)["duplicate"]
assert req("/traffic?subscription=" + str(sub["id"]))[0]["total"] == 3
reader = role("subread", ["subscriptions"])
data = req("/subscriptions/" + str(sub["id"]), key=reader)
assert "up" not in data and "down" not in data
redacted(data)
redacted(next(n for n in req("/nodes") if n["id"] == node["id"]))
assert all("secret" not in row for row in req("/grants"))
assert not any(
    key in json.dumps(req("/audit-events"))
    for key in (node["key"], sub["link"], client)
)
broken = req(
    "/grants", {"name": prefix + "bad", "role": prefix + "missing"}, status=400
)
assert json.loads(broken) == {"error": "invalid request"}
assert scalar(f"select count(*) from principals where name='{prefix}bad'") == "0"
req("/grants", {"name": prefix + "bad", "role": "root", "enabled": "false"}, status=400)
limited = role(
    "only", ["policy", "deploy", "monitor", "upgrade"], groups=["unrelated" + prefix]
)
for path in ["/releases", "/release-policies", "/notifications", "/upgrades"]:
    assert req(path, key=limited) == []
req("/releases/" + str(release["id"]), key=limited, status=403)
assert release["id"] in [
    row["id"] for row in req("/releases", key=role("allowed", ["deploy"]))
]
print(
    "PASS mixed unauthorized report rolled back with ACK, stable replay, redaction, FK error mapping"
)
