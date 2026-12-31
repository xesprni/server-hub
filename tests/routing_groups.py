"""Policy-group integration using only synthetic nodes and a loopback Hub."""

import copy
import json
import os
import re
from concurrent.futures import ThreadPoolExecutor

from isolated import local_pg
from lab import hub, prefix, req, role

local_pg()
group = prefix
writer = role("editor", ["routing", "subscriptions"])
reader = role("viewer", ["routing-read"])
reviewer = role("reviewer", ["routing-read", "subscriptions"])
denied = role("outsider", ["routing", "subscriptions"], [prefix + "Other"])
source = next(
    s["id"]
    for s in req("/routing/sources")["items"]
    if s["origin"]["adapter"] == "v2fly"
)


def endpoint(name, team=group):
    return req(
        "/nodes",
        {
            "name": prefix + "-" + name,
            "address": "127.0.0.1",
            "port": 31536,
            "grp": team,
        },
    )["id"]


nodes = [endpoint(s) for s in ("HK02", "HK01", "JP01", "HKEX", "US01")]
foreign = endpoint("Other", prefix + "Other")
sub = req("/subscriptions", {"name": prefix, "nodes": nodes[:4]})
sid = sub["id"]


def update(**v):
    req("/subscriptions/" + str(sid), v, method="PATCH")


def ref(g):
    return {"kind": "group", "groupId": g}


def static(i):
    return {"kind": "node", "nodeId": i}


def selector(field="name", mode="keyword", include=None, exclude=None):
    return {
        "kind": "filter",
        "field": field,
        "mode": mode,
        "include": include or [],
        "exclude": exclude or [],
        "sort": "name-asc",
    }


def entry(k, t, *m, **probe):
    return {
        "id": k,
        "name": k + " group",
        "type": t,
        "members": list(m),
        "probe": probe,
    }


def example(client):
    return {
        "client": client,
        "mode": "hybrid",
        "terminal": "entry",
        "sources": [
            {
                "id": source,
                "items": [
                    {
                        "path": os.environ["TEST_SERVICE"],
                        "enabled": True,
                        "target": "entry",
                    }
                ],
            }
        ],
        "rules": [
            {
                "id": "pin",
                "type": "DOMAIN",
                "value": "one.example.test",
                "target": "fast",
                "enabled": True,
            }
        ],
        "groupSubscription": sid,
        "groupDefaults": {
            "intervalSeconds": 120,
            "timeoutMs": 5000,
            "url": "https://check.example.org/probe",
        },
        "proxyGroups": [
            entry(
                "entry", "select", ref("manual"), {"kind": "builtin", "value": "DIRECT"}
            ),
            entry("manual", "select", ref("fast"), ref("backup"), ref("pool")),
            entry(
                "fast",
                "url-test",
                static(nodes[0]),
                selector("name", "regex", ["HK[0-9]+$"], ["EX"]),
                selector("region", "keyword", ["TW"]),
                intervalSeconds=90,
                **({"toleranceMs": 25} if client == "mihomo" else {}),
            ),
            entry("backup", "fallback", selector("region", "keyword", ["JP"])),
            entry(
                "pool",
                "load-balance",
                selector(exclude=["EX"]),
                url="https://speed.example.org/ping",
            ),
        ],
    }


def check(d, actor=writer):
    return req("/routing/preview", dict(d, kind="plan"), actor)


def save(d, r, code=200):
    path = "/routing/plans" + ("/" + str(d["id"]) if d.get("id") else "")
    return req(
        path,
        dict(d, groupProof=r.get("groupProof"), versions=r["versions"]),
        writer,
        method="PATCH" if d.get("id") else "POST",
        status=code,
    )


def issue(p, merged):
    mi = p["spec"]["client"] == "mihomo"
    fmt = ("yaml" if mi else "conf") if merged else ("classical" if mi else "list")
    payload = {
        "plan": p["id"],
        "name": prefix + fmt,
        "kind": "merged" if merged else "rules",
        "format": fmt,
        "subscription": sid if merged else None,
    }
    view = req("/routing/preview", payload, writer)
    assert view["valid"] and "127.0.0.1" not in view["preview"]
    if not merged:
        assert "groupPreview" not in view
    draft = dict(
        payload, confirmed=True, planRevision=p["revision"], versions=view["versions"]
    )
    req("/routing/links", draft, writer, status=409)
    confirmed = dict(draft, groupProof=view["groupProof"], review=view["deliveryProof"])
    req("/routing/links", dict(confirmed, name="other"), writer, status=409)
    return req("/routing/links", confirmed, writer)["link"]


def fetch(url, status=200):
    return req(url, key=None, raw=True, status=status).decode()


def child(data):
    match = re.search(re.escape(hub) + r"(/routing/providers/[\w/-]+)", data)
    assert match
    return match[1]


def verify(data, mi, updated=False):
    assert "entry group" in data and "manual group" in data
    assert "fast group" in data and "backup group" in data
    assert ("MATCH,entry group" if mi else "FINAL,entry group,dns-failed") in data
    assert ("timeout: 5000" if mi else "timeout=5") in data
    assert ("interval: 90" if mi else "interval=90") in data
    assert ("consistent-hashing" in data) == mi
    assert ("tolerance: 25" in data) == mi and "tolerance=" not in data
    assert "https://speed.example.org/ping" in data
    assert ("US01" in data) == updated


def run(client):
    mi = client == "mihomo"
    d = {"spec": example(client), "name": prefix + client, "group": group}
    v = check(d)
    assert v["valid"], v.get("groupResolution", v["errors"])
    graph = v["groupResolution"]
    assert graph["depth"] == 3 and graph["structureValid"] and graph["warnings"] == 1
    assert graph["groups"][2]["members"][1]["duplicates"] == 1
    assert graph["groups"][2]["ordered"] == [
        prefix + "-HK02-" + str(nodes[0]),
        prefix + "-HK01-" + str(nodes[1]),
    ]
    assert graph["groups"][4]["ordered"][0].startswith(prefix + "-HK01")
    assert graph["groups"][2]["probe"]["timeout"] == (5000 if mi else 5)
    assert "127.0.0.1" not in json.dumps(v)
    if pair := os.environ.get("TEST_PAIR"):
        other_source = next(
            s["id"]
            for s in req("/routing/sources")["items"]
            if s["origin"]["adapter"] == "meta"
        )
        draft = copy.deepcopy(d)
        x = draft["spec"]
        x["sources"][0]["items"][0]["path"] = pair
        x["sources"].append(
            {
                "id": other_source,
                "items": [
                    {
                        "path": f"geosite/classical/{pair}.list",
                        "target": "fast",
                        "enabled": True,
                    }
                ],
            }
        )
        for cycles in (0, 1):
            if cycles:
                x["proxyGroups"][1]["members"].append(ref("entry"))
            result = check(draft)
            assert not result["valid"]
            health = result["health"]
            assert health["groupErrors"] == cycles and health["unresolved"] == 2
            assert (
                health["pendingReview"] == health["excluded"] == health["blocking"] == 0
            )
            assert health["structureValid"] == (cycles == 0)
            save(draft, result, 409)
        print("PASS", client, "2 conflicts with zero and one group error stay blocked")
    saved = save(d, v)
    assert saved["spec"]["proxyGroups"] == d["spec"]["proxyGroups"]
    req(
        "/routing/eligible?group=" + group + "&subscription=" + str(sid),
        key=denied,
        status=403,
    )
    options = req(
        "/routing/eligible?group=" + group + "&subscription=" + str(sid), key=writer
    )[0]["options"]
    assert {t["id"] for t in options} == set(nodes[:4]) and all(
        set(t) == {"name", "id", "region"} for t in options
    )
    r = req("/routing/preview", {"plan": saved["id"], "kind": "plan"}, reader)
    assert not r["valid"] and not r["groupResolution"]["authorized"]
    health = r["health"]
    assert health["access"] == "denied" and health["state"] == "blocked"
    assert health["structureValid"] and not health["formats"]
    assert health["pendingReview"] == health["groupErrors"] == 0
    assert (
        "HK01" not in json.dumps(r)
        and "ordered" not in r["groupResolution"]["groups"][0]
    )
    assert not any(
        x.get("spec", {}).get("groupSubscription")
        for x in req("/routing/plans", key=reader)
    )
    assert not req("/routing/plans", key=denied)
    capabilities = req("/routing/sources", key=reviewer)
    assert not capabilities["write"] and not capabilities["merged"]
    reviewed = req("/routing/preview", {"plan": saved["id"], "kind": "plan"}, reviewer)
    assert reviewed["health"]["access"] == "verified"
    assert reviewed["groupResolution"]["groups"] == graph["groups"]
    assert reviewed["groupPreview"] == v["groupPreview"]
    req("/routing/plans/" + str(saved["id"]), saved, reviewer, "PATCH", 403)
    req("/routing/links", {"plan": saved["id"]}, reviewer, status=403)
    plain = issue(saved, False)
    assert " group" not in fetch(plain) and "probe" not in fetch(plain)
    url = issue(saved, True)
    rows = [x for x in req("/routing/links", key=reader) if x["plan"] == saved["id"]]
    req("/routing/links/" + str(rows[0]["id"]) + "/rotate", {}, reviewer, status=403)
    assert len(rows) == 2 and all(
        not x["canEdit"] and x["state"] == "restricted" for x in rows
    )
    data = fetch(url)
    verify(data, mi)
    dep = child(data)
    fetch(dep)
    stale = check(saved)
    update(nodes=nodes)
    verify(fetch(url), mi, True)
    fetch(dep, 404)
    save(saved, stale, 409)

    def reopened():
        return next(
            x for x in req("/routing/plans", key=writer) if x["id"] == saved["id"]
        )

    update(nodes=nodes[1:])
    hidden = reopened()
    assert hidden["spec"]["proxyGroups"][2]["members"][0]["nodeId"] == 0
    assert not check(hidden)["valid"]
    save(hidden, stale, 409)
    fetch(url, 404)
    fetch(plain, 404)
    update(nodes=nodes[:4])
    verify(fetch(url), mi)
    other = copy.deepcopy(saved)
    other["spec"]["proxyGroups"][0]["name"] = "Renamed"
    other["spec"]["proxyGroups"][2]["name"] = "Fast renamed"
    result = save(other, check(other))
    renamed = fetch(url)
    assert (
        "Renamed" in renamed
        and "Fast renamed" in renamed
        and "entry group" not in renamed
    )
    assert ("MATCH,Renamed" if mi else "FINAL,Renamed,dns-failed") in renamed
    fetch(dep, 404)
    dep = child(renamed)
    for changes in [
        {"enabled": False},
        {"expires": 1},
        {"nodes": [foreign, *nodes[:4]]},
    ]:
        update(**changes)
        row = reopened()
        assert row["health"]["state"] == "blocked" and not check(row)["valid"]
        if "nodes" in changes:
            assert row["spec"]["groupSubscription"] is None
            assert row["spec"]["proxyGroups"][2]["members"][0]["nodeId"] == 0
        else:
            assert row["spec"]["groupSubscription"] == sid
            assert row["spec"]["proxyGroups"] == result["spec"]["proxyGroups"]
        save(row, check(row), 409)
        for u in (url, dep):
            fetch(u, 404)
        update(enabled=True, expires=0, nodes=nodes[:4])
        assert reopened()["spec"] == result["spec"] and check(reopened())["valid"]
        fetch(url)
        fetch(dep)
    req(
        "/roles",
        {"name": prefix + "editor", "permissions": ["routing"], "groups": [group]},
    )
    for u in (url, dep):
        fetch(u, 404)
    assert not check(result)["valid"]
    assert reopened()["spec"]["groupSubscription"] is None
    req(
        "/roles",
        {
            "name": prefix + "editor",
            "permissions": ["routing", "subscriptions"],
            "groups": [group],
        },
    )
    fetch(url)
    fetch(dep)

    def attempt(target):
        new = copy.deepcopy(result)
        new["spec"]["proxyGroups"][0]["name"] = target
        try:
            return save(new, check(new))["revision"]
        except AssertionError as e:
            assert "409" in str(e)
            return 409

    with ThreadPoolExecutor(2) as ex:
        assert sorted(ex.map(attempt, ["First", "Second"])) == [3, 409]
    print(
        "PASS",
        client,
        "mixed, depth, order, dynamic update, stale dependency and save, rename, permissions and concurrency",
    )
    for problem in [
        "cycle",
        "self",
        "missing",
        "empty",
        "unavailable",
        "invalid-filter",
        "case",
        "reserved",
        "name-collision",
        "group-depth",
        "endpoint",
        "range",
        "timeout",
        "tolerance",
        "manual",
        "dangling",
    ]:
        bad = copy.deepcopy(d)
        g = bad["spec"]["proxyGroups"]
        if problem == "cycle":
            g[1]["members"].append(ref("entry"))
        if problem == "self":
            g[0]["members"].append(ref("entry"))
        if problem == "missing":
            g[1]["members"].append(ref("absent"))
        if problem == "empty":
            g[4]["members"] = [selector(include=["zz-no-hit"])]
        if problem == "unavailable":
            g[1]["members"].append(static(foreign))
        if problem == "invalid-filter":
            g[1]["members"].append(selector("name", "regex", ["(?=x)"]))
        if problem == "case":
            g[0]["name"] = g[1]["name"].upper()
        if problem == "reserved":
            g[1]["name"] = "DIRECT"
        if problem == "name-collision":
            g[0]["name"] = prefix + "-HK02-" + str(nodes[0])
        if problem == "group-depth":
            g.extend(
                [
                    entry(
                        "nested" + str(i),
                        "select",
                        ref("nested" + str(i + 1) if i < 8 else "entry"),
                    )
                    for i in range(9)
                ]
            )
        if problem == "endpoint":
            g[2]["probe"]["url"] = "https://localhost/test"
        if problem == "range":
            g[2]["probe"]["intervalSeconds"] = 29
        if problem == "timeout":
            bad["spec"]["groupDefaults"]["timeoutMs"] = 999 if mi else 2500
        if problem == "tolerance":
            g[4]["probe"]["toleranceMs"] = 1
        if problem == "manual":
            g[0]["probe"]["intervalSeconds"] = 120
        if problem == "dangling":
            g.pop(0)
        problem_view = check(bad)
        assert (
            not problem_view["valid"] and problem_view["health"]["groupErrors"] > 0
        ), problem
        if problem == "cycle":
            assert problem_view["groupResolution"]["errors"][0]["path"] == [
                "entry",
                "manual",
                "entry",
            ]
        save(bad, problem_view, 409)
    print("PASS", client, "16 blocked cases, no invalid save")


def group_limits(client):
    for count in (60, 61, 64, 65):
        spec = example(client)
        ids = [f"g{i}" for i in range(count)]
        spec["proxyGroups"] = [entry(k, "select", static(nodes[0])) for k in ids]
        spec["terminal"] = spec["sources"][0]["items"][0]["target"] = ids[0]
        spec["rules"] = [
            {
                "id": k,
                "type": "DOMAIN",
                "value": k + ".example.test",
                "target": k,
                "enabled": True,
            }
            for k in ids
        ]
        draft = {"spec": spec, "name": prefix + client + str(count), "group": group}
        result = check(draft)
        if count == 65:
            assert not result["valid"]
            save(draft, result, 400)
            continue
        assert result["valid"] and result["health"]["groupCount"] == count
        saved = save(draft, result)
        row = next(
            x for x in req("/routing/plans", key=writer) if x["id"] == saved["id"]
        )
        assert row["spec"]["proxyGroups"] == saved["spec"]["proxyGroups"]
        body = fetch(issue(row, True))
        assert all("," + k + " group" in body for k in ids)

    spec = example(client)
    graph = spec["proxyGroups"]
    graph[0]["members"] = [ref("entry")]
    graph[1]["members"] = [ref("manual")]
    graph[2]["members"] = [ref("unknown")]
    draft = {"spec": spec, "name": prefix + "invalid", "group": group}
    result = check(draft)
    assert not result["valid"]
    assert {"cycle", "missing-child"} <= {
        e["code"] for e in result["groupResolution"]["errors"]
    }
    assert len({e["group"] for e in result["groupResolution"]["errors"]}) >= 3
    save(draft, result, 409)
    print(
        "PASS", client, "60, 61, 64, 65 referenced groups and independent graph errors"
    )


for client in ("mihomo", "shadowrocket"):
    run(client)
    group_limits(client)
