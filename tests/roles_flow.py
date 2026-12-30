from lab import prefix, role, agent, req, adopt


def controls():
    host = prefix + "protected"
    a = role("ops", ["hosts", "monitor", "deploy"])
    key = agent(host, "isolated", ["monitor"])
    req("/hosts/" + host, key=a, status=403)
    req("/hosts/" + host + "/policy", {"policy": ["write"]}, method="PUT", status=403)
    req("/hosts/" + host + "/tasks", {"op": "deploy"}, status=403)
    req("/agent/poll", {"protocol": 2}, key, status=400)
    h = prefix + "agent"
    b = agent(h, prefix, ["monitor", "discover", "deploy"])
    req("/hosts/" + h + "/tasks", {"op": "summary"}, a)
    req(
        "/roles", {"name": prefix + "ops", "permissions": ["hosts"], "groups": [prefix]}
    )
    assert "task" not in req("/agent/poll", {"protocol": 1}, b)
    req("/hosts/" + host + "/revoke", {})
    req("/agent/poll", {"protocol": 1}, key, status=401)
    print("PASS cross-group, local ceiling, revocation, queued role recheck")
    req("/hosts/" + h + "/tasks", {"op": "discover"})
    p = req("/agent/poll", {"protocol": 1}, b)["task"]
    assert p == req("/agent/poll", {"protocol": 1}, b)["task"]
    r = {
        "protocol": 1,
        "id": p["id"],
        "result": {
            "ok": True,
            "data": {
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
        },
    }
    req("/agent/result", r, b)
    req("/agent/result", r, b)
    adopt(h, "app")
    settings = {
        "service": "app",
        "environment": prefix,
        "mode": "approval",
        "strategy": "pause",
        "hosts": [h],
    }
    req("/release-policies", settings, method="PUT")
    ci = role("ci", ["register", "deploy", "policy"], scope="app/" + prefix)
    art = {
        "service": "app",
        "environment": prefix,
        "version": "2",
        "kind": "package",
        "config": "base",
        "digest": "a" * 64,
        "event": prefix,
        "compatible": True,
        "arch": "aarch64",
        "os": "linux",
    }
    req("/release-policies", settings, ci, method="PUT", status=403)
    req("/artifacts", {**art, "environment": "other"}, ci, status=403)
    rel = req("/artifacts", art, ci)
    assert rel["state"] == "pending"
    assert req("/artifacts", art, ci) == rel
    path = "/releases/" + str(rel["id"])
    assert req(path, key=ci)["state"] == "pending"
    req(path + "/decisions", {"action": "approve"})
    p = req("/agent/poll", {"protocol": 1}, b)["task"]
    assert p["op"] == "deploy"
    req("/agent/result", {"protocol": 1, "id": p["id"], "result": {"ok": False}}, b)
    p = req("/agent/poll", {"protocol": 1}, b)["task"]
    assert p["op"] == "rollback"
    req(
        "/agent/result",
        {
            "protocol": 1,
            "id": p["id"],
            "result": {"ok": True, "data": {"healthy": True, "version": "old"}},
        },
        b,
    )
    assert req(path)["state"] == "paused"
    req(path + "/decisions", {"action": "abort"})
    print("PASS CI replay, scope, approval, deploy failure and rollback")
