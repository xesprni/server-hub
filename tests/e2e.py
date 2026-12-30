"""Run with an isolated Hub only. Never use a production key."""

import base64
import concurrent.futures
import hashlib
import json
import os
import pathlib
import secrets
import statistics
import subprocess
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


urlopen = build_opener(NoRedirect).open

root = pathlib.Path(__file__).resolve().parents[1]
hub = os.environ.get("TEST_HUB", "http://127.0.0.1:19818")
import re

if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{2,5}", hub):
    raise RuntimeError("isolated loopback Hub required")
admin = os.environ["BOOTSTRAP_KEY"]
work = root / ".local" / "lab" / secrets.token_hex(5)
work.mkdir(parents=True, mode=0o700)
prefix = "t" + work.name


def req(path, data=None, key=admin, method=None, status=200, headers=None, raw=False):
    h = {"Content-Type": "application/json"}
    if key:
        h["Authorization"] = "Bearer " + key
    h.update(headers or {})
    request = Request(
        hub + path,
        None if data is None else json.dumps(data).encode(),
        h,
        method=method,
    )
    try:
        r = urlopen(request, timeout=16)
    except HTTPError as e:
        r = e
    body = r.read()
    assert r.status == status, (
        path.split("/")[1],
        r.status,
        status,
        body[:80] if r.status >= 400 else "",
    )
    if status == 200:
        assert (
            "no-cache" if path.startswith("/subscribe/") else "no-store"
        ) in r.headers["Cache-Control"]
    if status != 200 or raw:
        return body
    return json.loads(body)


def role(name, perms, groups=None, scope=""):
    name = prefix + name
    req("/roles", {"name": name, "permissions": perms, "groups": groups or [prefix]})
    return req("/grants", {"name": name, "role": name, "scope": scope})["key"]


def agent(host, group, caps):
    k = req("/enrollments", {"host": host, "group": group})["enrollment"]
    v = {
        "protocol": 1,
        "version": "1.0",
        "os": "linux",
        "arch": "aarch64",
        "caps": caps,
    }
    conf = req("/agent/register", v, k)
    req("/agent/register", v, k, status=401)
    return conf["secret"]


def subscription():
    a = role("reader", ["traffic"])
    machine = req("/machines", {})
    nodes = [
        req(
            "/nodes",
            {
                "name": prefix + i,
                "address": "127.0.0.1",
                "port": 19822 + j,
                "grp": prefix,
                "machine": machine["id"],
            },
        )
        for j, i in enumerate("ab")
    ]
    n = nodes[0]["id"]
    sub = req(
        "/subscriptions",
        {"name": "Office", "groups": [prefix], "nodes": [n], "quota": 1000000},
    )
    sid = sub["id"]
    req("/me", key=sub["link"].split("/")[-1], status=401)
    req("/subscriptions", {}, a, status=403)
    req(f"/subscriptions/{sid}/reset", {}, a, status=403)
    req("/releases", {}, a, status=403)
    req("/nodes", key=a, status=403)
    req("/me", headers={"Origin": "https://invalid.example"}, status=403)
    req("/me", key=nodes[0]["key"], status=401)
    for fmt in [
        "Clash",
        "ClashMeta",
        "General",
        "Loon",
        "QuantumultX",
        "Shadowrocket",
        "Shadowsocks",
        "SingBox",
        "Stash",
        "Surfboard",
        "Surge",
    ]:
        data = req(sub["link"] + "?format=" + fmt, key=None, raw=True)
        assert len(data) > 80
        if fmt in ["Clash", "ClashMeta", "Stash"]:
            assert len(json.loads(data)["proxies"]) == 2
        if fmt in ["General", "Shadowrocket"]:
            assert base64.b64decode(data).count(b"ss://") == 2
        if fmt == "QuantumultX":
            assert data.count(b"shadowsocks=") == 2
            assert (
                base64.b64decode(
                    req(
                        sub["link"] + "?format=quantumultx&encoding=base64",
                        key=None,
                        raw=True,
                    )
                )
                == data
            )
        if fmt == "Shadowsocks":
            assert (
                len(json.loads(data)["servers"]) == 2
                and json.loads(data)["bytes_used"] == 0
            )
        if fmt in ["Surfboard", "Surge"]:
            assert data.startswith(b"[Proxy]") and data.count(b"encrypt-method=") == 2
        if fmt == "Loon":
            assert data.count(b"=Shadowsocks,") == 2
        if fmt == "SingBox":
            assert len(json.loads(data)["outbounds"]) == 2
        (work / fmt).write_bytes(data)
    req(sub["link"] + "?format=unknown", key=None, status=400)
    req(
        "/api/server/machine/nodes",
        {"machine_id": machine["id"], "token": machine["key"]},
    )
    for node in nodes:
        q = "?node_id=" + str(node["id"]) + "&token=" + node["key"]
        assert any(
            s["id"] == sid for s in req("/api/server/user" + q, key=None)["users"]
        )

    def report(item):
        index, i = item
        data = {
            "node_id": nodes[index]["id"],
            "token": nodes[index]["key"],
            "event": "r" + str(i),
            "traffic": {str(sid): [10, 40]},
        }
        start = time.perf_counter()
        req("/api/server/report", data, key=None)
        return (time.perf_counter() - start) * 1000

    jobs = [(i % 2, i) for i in range(200)] * 2
    started = time.perf_counter()
    with concurrent.futures.ThreadPoolExecutor(12) as pool:
        ms = list(pool.map(report, jobs))
    elapsed = time.perf_counter() - started
    print(
        "reports",
        len(ms),
        "seconds",
        round(elapsed, 3),
        "req/s",
        round(len(ms) / elapsed, 1),
        "p50/p95 ms",
        round(statistics.median(ms), 2),
        round(sorted(ms)[379], 2),
    )
    totals = req("/traffic?subscription=" + str(sid), key=a)
    assert len(totals) == 2 and sum(i["total"] for i in totals) == 10000
    assert req(f"/subscriptions/{sid}")["up"] == 2000
    req(
        "/api/server/report",
        {
            "node_id": n,
            "token": nodes[0]["key"],
            "event": "r0",
            "traffic": {str(sid): [11, 41]},
        },
        status=409,
    )
    req(
        "/api/server/report",
        {"node_id": n, "token": nodes[0]["key"], "traffic": {str(sid): [-1, 41]}},
        status=400,
    )
    rotated = req(f"/subscriptions/{sid}/rotate-link", {})["link"]
    req(sub["link"], status=404)
    req(rotated, raw=True)
    path = f"/subscriptions/{sid}"
    for change in [
        {"quota": 1000},
        {"quota": 0, "expires": 1},
        {"expires": 0, "enabled": False},
    ]:
        req(path, change, method="PATCH")
        req(rotated, status=404)
    req(path, {"enabled": True}, method="PATCH")
    req(path + "/reset", {})
    assert req(path)["down"] == 0
    report((1, 201))
    assert req(path)["down"] == 40
    req(f"/nodes/{n}", {"enabled": False}, method="PATCH")
    assert len(json.loads(req(rotated + "?format=clash", raw=True))["proxies"]) == 1
    req(path, {"enabled": False}, method="PATCH")
    assert not req("/api/server/user" + q, key=None)["users"]
    (work / "node.json").write_text(
        json.dumps({"node": nodes[1], "machine": machine, "sub": sid})
    )
    print(
        "PASS subscriptions, formats, reset link, expiration, quota, auth and concurrent reports"
    )


def task(host, op, args=None, service="", key=admin):
    url = req(
        f"/hosts/{host}/tasks", {"op": op, "service": service, "args": args or {}}, key
    )["url"]
    for _ in range(50):
        r = req(url, key=key)
        if r["state"] not in ("sent", "queued"):
            return r
        time.sleep(0.25)
    raise RuntimeError("receipt timeout")


def adopt(host, service):
    data = req(f"/instances/{service}/adoption-preview", {"host": host})
    req(
        f"/instances/{service}/adoptions",
        {"host": host, "adopted": True, "fingerprint": data["fingerprint"]},
    )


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


def local_agent():
    path = work / "state"
    path.mkdir(mode=0o700)
    name = prefix + "mac"
    driver = work / "driver"
    driver.write_text(
        '#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\ncase "$1" in\nstatus) cat version;;\napply) echo "$2" >version;;\nrestore) echo "$3" >version;;\ncheck) test -f version;;\n*) exit 1;;\nesac\n'
    )
    driver.chmod(0o700)
    (work / "version").write_text("old")
    files = work / "files"
    files.mkdir()
    digest = hashlib.sha256(driver.read_bytes()).hexdigest()
    service = {
        "name": "web",
        "kind": "package",
        "runtime": "local",
        "driver": str(driver),
        "recoverable": True,
        "files": str(files),
        "allowed": ["test"],
        "artifacts": {digest: {"config": "base", "file": str(driver)}},
    }
    policy = {
        "hub": hub,
        "state": str(path),
        "caps": ["monitor", "discover", "read", "write", "deploy"],
        "poll": 1,
        "services": {"web": service},
    }
    policy_file = work / "agent.json"
    policy_file.write_text(json.dumps(policy))
    k = req("/enrollments", {"host": name, "group": prefix})["enrollment"]
    p = subprocess.Popen(
        [root / "target/debug/agent", policy_file],
        env={"PATH": os.environ["PATH"], "ENROLLMENT": k},
    )
    try:
        for _ in range(30):
            if req("/hosts/" + name)["registered"]:
                break
            time.sleep(0.2)
        assert task(name, "summary")["result"]["ok"]
        assert task(name, "discover")["result"]["ok"]
        req(
            "/hosts/" + name + "/tasks",
            {"op": "write", "service": "web", "args": {"path": "test"}},
            status=403,
        )
        adopt(name, "web")
        args = {"path": "test", "version": "", "body": "aGk="}
        assert task(name, "write", args, "web")["result"]["ok"]
        assert not task(name, "write", args, "web")["result"]["ok"]
        assert (
            task(name, "read", {"path": "test"}, "web")["result"]["data"]["body"]
            == "aGk="
        )
        req(
            "/release-policies",
            {
                "service": "web",
                "environment": prefix,
                "mode": "auto",
                "strategy": "pause",
                "hosts": [name],
            },
            method="PUT",
        )
        h = req("/hosts/" + name)
        rel = req(
            "/artifacts",
            {
                "service": "web",
                "environment": prefix,
                "version": "2",
                "kind": "package",
                "config": "base",
                "digest": digest,
                "event": prefix,
                "compatible": True,
                "arch": h["arch"],
                "os": h["os"],
            },
        )
        for _ in range(40):
            if req("/releases/" + str(rel["id"]))["state"] == "success":
                break
            time.sleep(0.25)
        assert (work / "version").read_text().strip() == digest
        assert req("/releases/" + str(rel["id"]))["state"] == "success"
        assert "aGk=" not in json.dumps(req("/audit-events"))
        print(
            "PASS native Agent registration, summary, discovery, adoption, edit conflict, digest deployment"
        )
    finally:
        p.terminate()
        p.wait()


if __name__ == "__main__":
    print("lab", work)
    req("/ready")
    for path in [
        "/v1/me",
        "/api/v1/me",
        "/v2/hosts",
        "/api/v2/server/config",
        "/v1/subscriptions",
        "/v1/ready",
    ]:
        req(path, status=404)
    print("PASS unversioned paths and legacy 404")
    subscription()
    controls()
    local_agent()
