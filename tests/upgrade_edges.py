"""Requires TASK_SECONDS=2 UPGRADE_TIMEOUT=1 SYNC_SECONDS=1 on the isolated test Hub."""

from lab import agent, req, prefix, role
import time

hosts = [prefix + c for c in "ab"]
keys = [agent(h, prefix, ["upgrade", "monitor"]) for h in hosts]
actor = role("installer", ["upgrade"])
plan = {"hosts": hosts, "digest": "5" * 64, "version": "test"}
batch = req("/upgrades", plan, actor)


def current():
    return next(r for r in req("/upgrades") if r["id"] == batch["id"])


def poll(i, **kw):
    return req("/agent/poll", {"protocol": 1, **kw}, keys[i]).get("task")


def ack(t):
    req(
        "/agent/result",
        {
            "protocol": 1,
            "id": t["id"],
            "result": {"ok": True, "data": {"staged": "test"}},
        },
        keys[0],
    )


task = poll(0)
ack(task)
req("/upgrades", plan, actor, status=409)
for _ in range(25):
    if current()["state"] == "stalled":
        break
    time.sleep(0.4)
assert current()["state"] == "stalled"
req("/upgrades", plan, actor, status=409)
req(
    "/grants",
    {"name": prefix + "installer", "role": prefix + "installer", "enabled": False},
)
receipt = {"task": task["id"], "state": "success"}
assert poll(0, upgrade=receipt, version="test") is None and poll(1) is None
assert current()["state"] == "denied"
poll(0, upgrade=receipt, version="test")
assert len(current()["results"]) == 1
ordinary = req("/hosts/" + hosts[1] + "/tasks", {"op": "summary"})
time.sleep(3)
assert poll(1) is None
assert req(ordinary["url"])["state"] in ["expired", "denied"]
print(
    "PASS stalled overlap denied, late upgrade receipt, mid-batch authorization loss, replay, ordinary task expiration"
)
