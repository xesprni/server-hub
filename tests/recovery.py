"""Run on an isolated lab with RELEASE_SECONDS=4. All task bodies are synthetic."""

from e2e import req, agent, adopt, role, prefix, admin
import time

hosts = [prefix + k for k in "ABC"]
keys = []
for host in hosts:
    k = agent(host, prefix, ["discover", "deploy", "write", "upgrade", "monitor"])
    keys.append(k)
    req(f"/hosts/{host}/tasks", {"op": "discover"})
    t = req("/agent/poll", {"protocol": 1}, k)["task"]
    req(
        "/agent/result",
        {
            "protocol": 1,
            "id": t["id"],
            "result": {
                "ok": True,
                "data": {
                    "engines": {},
                    "instances": [
                        {
                            "id": "web",
                            "source": "test",
                            "kind": "package",
                            "ready": True,
                            "recoverable": True,
                            "version": "old",
                        }
                    ],
                },
            },
        },
        k,
    )
    adopt(host, "web")


def start(strategy):
    scope = {"service": "web", "environment": prefix}
    req(
        "/release-policies",
        {**scope, "hosts": hosts, "strategy": strategy, "mode": "auto"},
        method="PUT",
    )
    event = str(time.monotonic_ns())
    r = req(
        "/artifacts",
        {
            **scope,
            "digest": "e" * 64,
            "config": "base",
            "kind": "package",
            "arch": "aarch64",
            "os": "linux",
            "event": event,
            "compatible": True,
            "version": event,
        },
    )
    return "/releases/" + str(r["id"])


def action(a, code=200, actor=admin, **kw):
    return req(path + "/decisions", {"action": a, **kw}, actor, status=code)


def poll(i):
    return req("/agent/poll", {"protocol": 1}, keys[i]).get("task")


def ack(i, t, ok=True, **extra):
    version = t["args"].get("previous") if t["op"] == "rollback" else "e" * 64
    req(
        "/agent/result",
        {
            "protocol": 1,
            "id": t["id"],
            "result": {"ok": ok, "data": {"healthy": ok, "version": version}, **extra},
        },
        keys[i],
    )


def step(i, op, ok=True, **kw):
    t = poll(i)
    assert t and t["op"] == op, (i, t and t["op"], op)
    ack(i, t, ok, **kw)


def state(expected):
    actual = req(path)["state"]
    assert actual == expected, (actual, expected)


def locked():
    req(
        f"/hosts/{hosts[0]}/tasks",
        {"op": "write", "service": "web", "args": {"path": "config"}},
        status=409,
    )


path = start("all")
step(0, "deploy")
step(1, "deploy", False, unchanged=True)
assert poll(1) is None
step(0, "rollback", False)
state("blocked")
action("retry")
step(0, "rollback")
state("reverted")
print("PASS unchanged all, blocked retries rollback")
for strategy in ["manual", "pause"]:
    path = start(strategy)
    step(0, "deploy")
    step(1, "deploy", False)
    if strategy == "pause":
        step(1, "rollback")
    state("paused")
    action("rollback")
    if strategy == "manual":
        step(1, "rollback")
    step(0, "rollback")
    state("reverted")
    print("PASS", strategy, "operator reverse")
path = start("pause")
step(0, "deploy", False)
step(0, "rollback")
action("retry")
for i in range(3):
    step(i, "deploy")
state("success")
path = start("manual")
step(0, "deploy", False, unchanged=True)
action("skip")
step(1, "deploy")
step(2, "deploy")
state("partial")
path = start("pause")
original = poll(0)
ack(0, original, False, unknown=True)
state("unknown")
action("abort", 409)
action("retry", 409)
locked()
action("inspect", task=original["id"])
check = poll(0)
assert check["op"] == "release_check"
ack(0, original)
state("running")
ack(0, check)
state("paused")
locked()
action("abort")
state("aborted")
ack(0, original)
state("aborted")
print(
    "PASS retry success, skip partial, unknown read-only inspection, late receipt fenced"
)
path = start("pause")
lost = poll(0)
time.sleep(6)
state("unknown")
locked()
action("abort", 409)
req("/hosts/" + hosts[0] + "/revoke", {})
proof = {
    "task": lost["id"],
    "host": hosts[0],
    "service": "web",
    "isolated": True,
    "evidence_sha256": "a" * 64,
}
action("fence", **proof)
state("unknown")
action("fence", 403, **proof)
second = role("other", ["admin"])
action("fence", actor=second, **proof)
state("aborted")
print("PASS watchdog and independent two-person isolation evidence")
