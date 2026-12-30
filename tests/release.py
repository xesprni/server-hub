"""Protocol-level three-host release tests. No external program is switched."""

from e2e import adopt, agent, prefix, req, role

hosts = [prefix + c for c in "ABC"]
keys = [agent(host, prefix, ["discover", "deploy"]) for host in hosts]
ci = role("ci", ["deploy", "register"], scope="app/" + prefix)
reviewer = role("reviewer", ["approve", "exception"])


def poll(i):
    return req("/agent/poll", {"protocol": 1}, keys[i]).get("task")


def result(i, t, ok, data):
    req(
        "/agent/result",
        {"protocol": 1, "id": t["id"], "result": {"ok": ok, "data": data}},
        keys[i],
    )


for i, host in enumerate(hosts):
    req("/hosts/" + host + "/tasks", {"op": "discover"})
    result(
        i,
        poll(i),
        True,
        {
            "engines": {},
            "instances": [
                {
                    "id": "app",
                    "source": "local",
                    "version": "old",
                    "ready": True,
                    "kind": "package",
                    "recoverable": True,
                }
            ],
        },
    )
    adopt(host, "app")


def configure(strategy, mode):
    req(
        "/release-policies",
        {
            "service": "app",
            "environment": prefix,
            "mode": mode,
            "strategy": strategy,
            "hosts": hosts,
        },
        method="PUT",
    )


def register(event, digest, compatible=True):
    return req(
        "/artifacts",
        {
            "event": prefix + event,
            "service": "app",
            "environment": prefix,
            "version": event,
            "kind": "package",
            "config": "base",
            "arch": "aarch64",
            "os": "linux",
            "digest": digest * 64,
            "compatible": compatible,
        },
        ci,
    )


def step(i, op, ok):
    t = poll(i)
    assert t and t["op"] == op
    assert poll(i) == t
    version = t["args"]["previous"] if op == "rollback" else t["args"]["info"]["digest"]
    result(i, t, ok, {"healthy": ok, "version": version})


def decide(path, action, status=200):
    return req(path + "/decisions", {"action": action}, reviewer, status=status)


for strategy, digest, expected in [
    ("all", "a", "reverted"),
    ("continue", "b", "partial"),
    ("pause", "c", "paused"),
    ("manual", "d", "paused"),
]:
    configure(strategy, "auto")
    path = "/releases/" + str(register(strategy, digest)["id"])
    step(0, "deploy", True)
    assert not poll(2)
    step(1, "deploy", False)
    if strategy != "manual":
        step(1, "rollback", True)
    if strategy == "all":
        step(0, "rollback", True)
    if strategy == "continue":
        step(2, "deploy", True)
    else:
        assert not poll(2)
    assert req(path)["state"] == expected
    if expected == "paused":
        req(path + "/decisions", {"action": "abort"})
    print("PASS", strategy, expected)
configure("pause", "approval")
artifact = register("danger", "e", False)["artifact"]
req("/releases", {"artifact": artifact}, status=409)
for action in ["reject", "exception"]:
    release = req(
        "/releases",
        {
            "artifact": artifact,
            "recovery": {
                "owner": "operator",
                "steps": "restore snapshot",
                "verify": "read fixture",
            },
        },
    )
    path = "/releases/" + str(release["id"])
    assert not poll(0)
    if action == "reject":
        assert decide(path, "reject")["state"] == "rejected" and not poll(0)
    else:
        assert decide(path, "approve")["state"] == "pending" and not poll(0)
        assert decide(path, "exception")["state"] == "running"
        step(0, "deploy", False)
        assert req(path)["state"] == "paused" and not poll(1) and not poll(0)
        req(path + "/decisions", {"action": "abort"})
stale = "/releases/" + str(register("stale", "f")["id"])
configure("manual", "manual")
decide(stale, "approve", 409)
assert not poll(0)
print("PASS recovery gate, separate approvals, rejection and stale policy")
