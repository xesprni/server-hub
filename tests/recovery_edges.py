"""Black-box regressions. Requires RELEASE_SECONDS=3 TASK_SECONDS=3 MAX_FILE_BYTES=262144."""

import sys, time, hashlib, concurrent.futures
from lab import req, agent, admin, role, adopt, prefix

h = prefix + "edge"
caps = ["monitor", "discover", "read", "write", "control", "deploy"]
secret = agent(h, prefix, caps)


def poll():
    return req("/agent/poll", {"protocol": 1}, secret).get("task")


def ack(t, result, status=200, token=None):
    return req(
        "/agent/result",
        {"id": t["id"], "protocol": 1, "result": result},
        token or secret,
        status=status,
    )


def enqueue(op, **args):
    return req("/hosts/" + h + "/tasks", {"service": "app", "op": op, "args": args})


def discover(source="site", include=True):
    enqueue("discover")
    ack(
        poll(),
        {
            "ok": True,
            "data": {
                "engines": {"systemd": "ready"},
                "instances": [
                    {
                        "id": "app",
                        "runtime": "systemd",
                        "source": source,
                        "version": "old",
                        "kind": "package",
                        "recoverable": True,
                        "ready": True,
                    }
                ]
                if include
                else [],
            },
        },
    )


def start(strategy, status=200):
    scope = {"service": "app", "environment": prefix}
    if status == 200:
        req(
            "/release-policies",
            {**scope, "strategy": strategy, "mode": "auto", "hosts": [h]},
            method="PUT",
        )
    r = req(
        "/artifacts",
        {
            **scope,
            "kind": "package",
            "version": "next",
            "digest": "b" * 64,
            "arch": "aarch64",
            "os": "linux",
            "config": "cfg",
            "compatible": True,
            "event": str(time.monotonic_ns()),
        },
        status=status,
    )
    if status == 200:
        return "/releases/" + str(r["id"])


def action(path, a, status=200):
    return req(path + "/decisions", {"action": a}, status=status)


def setup():
    discover()
    adopt(h, "app")


def changed():
    setup()
    path = start("manual")
    ack(poll(), {"ok": False, "error": "health check failed"})
    assert req(path)["state"] == "paused"
    try:
        action(path, "retry", 409)
    except AssertionError:
        ack(poll(), {"ok": False, "error": "state drift", "unchanged": True})
        response = action(path, "rollback")
        print(
            "retry accepted after switch, rollback state",
            response["state"],
            "next task",
            bool(poll()),
        )
        raise
    action(path, "rollback")
    assert req(path)["state"] == "running"
    start("manual", 409)
    t = poll()
    assert t["op"] == "rollback"
    ack(t, {"ok": True, "data": {"healthy": True, "version": "old"}})
    assert req(path)["state"] == "reverted"
    print(
        "PASS changed failure blocks forward retry and retains lock until verified rollback"
    )


def timeout():
    setup()
    path = start("pause")
    ack(poll(), {"ok": False})
    time.sleep(5)
    state = req(path)["state"]
    print("queued rollback timeout state", state)
    assert state == "blocked"
    action(path, "skip", 409)
    action(path, "retry")
    assert poll()["op"] == "rollback"


def invalid():
    setup()
    for metadata in [
        {"size": 524288, "version": "d" * 64},
        {"size": 12, "version": "bad"},
        {"size": -1},
    ]:
        r = req(
            "/transfers", {"host": h, "service": "app", "mode": "read", "path": "x"}
        )
        meta = poll()
        ack(meta, {"ok": True, "data": metadata})
        ack(meta, {"ok": True, "data": metadata})
        assert req(r["url"])["state"] == "failed"
        assert req("/transfers/" + r["transfer"])["meta"]["state"] == "failed"
        assert meta["args"]["max_bytes"] == 262144
        enqueue("summary")
        n = poll()
        assert n["op"] == "summary"
        ack(n, {"ok": True})
    print(
        "PASS oversized and malformed metadata durably rejected, acknowledged, following poll succeeds"
    )


def unknown():
    setup()
    req(
        "/release-policies",
        {
            "service": "app",
            "environment": prefix,
            "strategy": "manual",
            "mode": "auto",
            "hosts": [h],
        },
        method="PUT",
    )
    job = enqueue("write", path="x", body="YQ==", version="")
    previous = poll()
    ack(previous, {"ok": False, "unknown": True})
    start("manual", 409)
    url = job["url"] + "/inspect"
    req(url, {}, role("observer", ["read", "hosts"]), status=403)
    ack(previous, {"ok": True, "data": {"version": hashlib.sha256(b"a").hexdigest()}})
    assert req(job["url"])["state"] == "unknown"

    def request(_):
        try:
            return req(url, {})["id"]
        except AssertionError as exc:
            if exc.args[0][1] != 409:
                raise
            return None

    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        results = list(pool.map(request, range(4)))
    assert len([i for i in results if i]) == 1
    check = poll()
    ack(check, {"ok": True, "data": {}})
    assert req(job["url"])["state"] == "unknown"
    start("manual", 409)
    req(url, {})
    task = poll()
    assert task["op"] == "verify_write"
    args = task["args"]
    assert args["path"] == "x" and "body" not in args
    ack(
        task,
        {
            "ok": True,
            "data": {
                "challenge": args["challenge"],
                "prior": previous["id"],
                "observed": "after",
            },
        },
    )
    assert req(job["url"])["state"] == "resolved"
    ack(previous, {"ok": False, "unknown": True})
    req(url, {}, status=409)
    assert req(start("manual"))["state"] == "running"
    print(
        "PASS unknown write, late receipt ignored, authorization, concurrency, missing evidence, proof, next release"
    )


def stale():
    setup()
    job = enqueue("restart")
    original = poll()
    ack(original, {"ok": False, "unknown": True})
    req(job["url"] + "/inspect", {})
    check = poll()
    req("/hosts/" + h + "/revoke", {})
    ack(
        check,
        {
            "ok": True,
            "data": {
                "challenge": check["args"]["challenge"],
                "prior": original["id"],
                "observed": "running",
            },
        },
        401,
    )
    req(job["url"] + "/inspect", {}, status=403)
    proof = {"service": "app", "host": h, "isolated": True, "evidence_sha256": "c" * 64}
    req(job["url"] + "/fence", proof, status=409)
    time.sleep(4)
    req(job["url"] + "/fence", {**proof, "isolated": False}, status=409)
    assert req(job["url"] + "/fence", proof)["state"] == "unknown"
    req(job["url"] + "/fence", proof, status=403)
    other = role("second", ["admin"])
    assert req(job["url"] + "/fence", proof, other)["state"] == "resolved"
    print(
        "PASS revoked identity cannot confirm stale task; physical fence requires expiry and two active admins"
    )


def denied_back():
    setup()
    path = start("pause")
    ack(poll(), {"ok": False})
    req("/hosts/" + h + "/policy", {"policy": ["monitor"]}, method="PUT")
    assert poll() is None and req(path)["state"] == "blocked"
    action(path, "skip", 409)
    print("PASS reauthorization denial of queued rollback blocks skip")


def late():
    setup()
    job = enqueue("discover")
    t = poll()
    req("/hosts/" + h + "/policy", {"policy": ["monitor"]}, method="PUT")
    ack(t, {"ok": True, "data": {"engines": {"systemd": "ready"}, "instances": []}})
    assert req("/hosts/" + h + "/instances")[0]["adopted"]
    print("PASS stale discovery receipt cannot drop inventory")


def transfers():
    setup()
    owner = role("owner", ["write", "hosts"])

    def new():
        return req(
            "/transfers",
            {
                "host": h,
                "mode": "write",
                "service": "app",
                "path": "x",
                "size": 1,
                "version": "",
                "sha256": "a" * 64,
            },
            owner,
        )["transfer"]

    ident = new()
    req(
        "/transfers/" + ident + "/cancel",
        {},
        role("other", ["write", "hosts"]),
        status=404,
    )
    req("/transfers/" + ident + "/cancel", {}, admin)
    for cause in ["release", "drift", "gone"]:
        ids = [new() for i in range(4)]
        if cause == "release":
            snap = req("/instances/app/adoption-preview", {"host": h})
            req(
                "/instances/app/adoptions",
                {"host": h, "fingerprint": snap["fingerprint"], "adopted": False},
            )
        else:
            discover("updated", cause != "gone")
        assert (
            req("/agent/poll", {"protocol": 1, "spooled": True}, secret)[
                "active_transfers"
            ]
            == []
        )
        if cause == "gone":
            discover()
        adopt(h, "app")
    print(
        "PASS transfer admin cleanup, unrelated owner denied, adoption, drift and disappearance reclaimed slots"
    )


if __name__ == "__main__":
    {
        "late": late,
        "denied_back": denied_back,
        "changed": changed,
        "timeout": timeout,
        "invalid": invalid,
        "unknown": unknown,
        "stale": stale,
        "transfers": transfers,
    }[sys.argv[1]]()
