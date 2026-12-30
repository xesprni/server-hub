import base64, concurrent.futures, json, statistics, time
from lab import req, role, prefix, work


def subscription(benchmark=False):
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
    for fmt in (
        []
        if benchmark
        else [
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
        ]
    ):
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
    if benchmark:
        return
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
