"""Exercise the Console contracts on a disposable, synchronized PG18 lab only."""

import json
import os
from concurrent.futures import ThreadPoolExecutor

import yaml
from isolated import local_pg
from lab import req, role, prefix, hub
from portal_db import sql
from routing_priority import verify_order

assert __debug__ and local_pg() and os.environ["LAB_DB"].startswith("hub-lab-layer-p1-")
assert len(req("/routing/sources")["items"]) == 20
root = "/api/node-groups"
subs = "/api/subscriptions"
plans = "/api/routing/plans/"
member = role("group-reader", ["nodes"], ["default"])


def group(name, **kw):
    return req(root, dict(slug=prefix + name, name=name, **kw))


def node(name):
    return req(
        "/nodes",
        dict(name=prefix + "-" + name, address="192.0.2.12", grp="default", port=8443),
    )["id"]


def ids(g):
    return sorted(n["id"] for n in g["members"])


jp, hk = node("JP-1"), node("HK-1")
a = group("east", member_ids=[jp])
b = group(
    "west",
    match_mode="hybrid",
    rule_filter={"regions": ["HK"], "keyword": prefix},
    member_ids=[jp],
)
c = group("spare")
path = root + "/" + str(a["id"])
other = root + "/" + str(b["id"])
assert ids(b) == [jp, hk]
new_hk = node("HK-2")
assert ids(req(other)) == [jp, hk, new_hk]
req(root, dict(slug="cannot", name="private"), key=member, status=403)
req(other, {"force_unbind": True}, key=member, method="DELETE", status=403)
hidden = role("hidden", ["nodes"], ["private"])
assert not req("/api/nodes", key=hidden)
req(other + "/members/batch", {"remove_node_ids": [new_hk]})
assert ids(req(other)) == [jp, hk]
req(other + "/members/batch", {"add_node_ids": [new_hk]})
assert len(next(n for n in req("/api/nodes") if n["id"] == jp)["groups"]) >= 3
with ThreadPoolExecutor(2) as pool:
    list(
        pool.map(
            lambda i: req(path + "/members/batch", {"add_node_ids": [i]}), [hk, new_hk]
        )
    )
assert ids(req(path)) == [jp, hk, new_hk]
req(path, dict(revision=a["revision"], name="stale"), method="PATCH", status=409)
req(path, dict(name="East"), method="PATCH")
assert req(path)["name"] == "East"
print(
    "PASS 01-06 dynamic membership, overrides, multi-membership, RBAC and serialized batch"
)
base = req("/routing/plans")[0]
copy = dict(spec=base["spec"], name=prefix, group=base["group"], enabled=True)
approved = req("/routing/preview", dict(copy, kind="plan"))
p = req("/routing/plans", dict(copy, versions=approved["versions"]))
api = plans + str(p["id"]) + "/"
p["spec"]["node_group_ids"] = [a["id"]]
p["spec"]["proxyGroups"][0]["members"].insert(
    0, {"kind": "node_group", "group_id": a["id"]}
)
items = [
    dict(
        id="rule1",
        type="DOMAIN-SUFFIX",
        value="example.org",
        target="Default",
        enabled=True,
    ),
    dict(
        id="rule2",
        type="DOMAIN",
        value="abc.example.org",
        target="DIRECT",
        enabled=True,
    ),
    dict(
        id="rule3",
        type="DOMAIN",
        value="abc.example.org",
        target="REJECT",
        enabled=True,
    ),
]
p["spec"]["rules"] = items
diff = req(api + "diff", p)
assert {c["kind"] for c in diff["conflicts"]} >= {"duplicate", "shadowed"}
assert (
    req(api + "simulate-match", dict(p, target="abc.example.org"))["group"] == "Default"
)
items[:] = [items[1], items[0], dict(items[2], enabled=False)]
assert (
    req(api + "simulate-match", dict(p, target="abc.example.org"))["exit"] == "DIRECT"
)
draft = req(api + "draft", p, method="PATCH")
assert req(api + "history")["draft"]["revision"] == draft["revision"]
assert req("/routing/plans")[-1]["revision"] == 1
assert req(path)["ref_counts"]["routing_plans"] == 1
diff = req(api + "diff", {})
assert diff["changes"] and not diff["conflicts"]
assert "REDACTED" in diff["preview"] and "192.0.2.12" not in diff["preview"]


def approve(data, revision, draft_version=0, **kw):
    return dict(
        confirmed=True,
        digest=data["digest"],
        versions=data["versions"],
        groupProof=data["groupProof"],
        revision=revision,
        draft_revision=draft_version,
        **kw,
    )


body = approve(diff, 1, draft["revision"])
saved = req(api + "publish", body)
assert saved["revision"] == 2
req(api + "publish", body, status=409)
for i in (1, 2):
    endpoint = plans + str(i) + "/"
    view = req(endpoint + "diff", {})
    assert len(view["resolution"]["groups"]) == (19 if i == 1 else 24)
    if i == 1:
        doc = yaml.safe_load(view["preview"])
        verify_order(doc["rules"])
        dynamic = [g for g in doc["proxy-groups"] if g.get("include-all")]
        assert len(dynamic) == 8 and all(
            g["empty-fallback"] == "REJECT" for g in dynamic
        )
    else:
        assert "[Proxy Group]" in view["preview"] and "[Rule]" in view["preview"]
hit = req(api + "simulate-match", {"target": "api.anthropic.com"})
assert hit["chain"][:3] == ["Claude", "AI", "默认代理"] and hit["exit"].startswith(
    prefix
)
assert req(api + "simulate-match", {"target": "192.168.1.1"})["exit"] == "DIRECT"
print(
    "PASS 07-09 real source simulation, default exports, conflict resolution, draft isolation and stale publish"
)
data = dict(
    node_group_ids=[a["id"], b["id"]],
    explicit_node_ids=[jp],
    excluded_node_ids=[new_hk],
    routing_plan_id=p["id"],
)
check = req(subs + "/preview-coverage", data)
assert check["total_count"] == 2 and check["region_counts"] == {"HK": 1, "JP": 1}
assert check["coverage_warning_count"] > 0 and len(check["coverage"]) >= 8
sub = req(
    subs,
    dict(
        data,
        display_name=prefix,
        owner_kind="self",
        delivery_mode="routing",
        quota_bytes=10**12,
        reset_period_days=90,
    ),
)
subpath = subs + "/" + str(sub["id"])
original = req(subpath)
assert len(original["nodes_readiness"]) == 2 and original["period"] == 90 * 86400
req(subpath, dict(remark="OK", revision=original["revision"]), method="PATCH")
req(
    subpath,
    dict(remark="stale", revision=original["revision"]),
    method="PATCH",
    status=409,
)
req(subpath + "/resync", dict(node_id=jp))
links = []
for mode, fmt in [("routing", "yaml"), ("nodes_only", "clashmeta")]:
    params = "?mode=" + mode + "&format=" + fmt
    assert "link" not in req(subpath + "/delivery" + params)
    req(subpath + "/delivery" + params + "&reveal=true", key=member, status=403)
    link = req(subpath + "/delivery" + params + "&reveal=true")["link"]
    assert link.startswith(hub + "/")
    links.append(link[len(hub) :])
    # Never include credentials or a URL in diagnostics.
    from lab import urlopen

    with urlopen(link, timeout=15) as r:
        assert r.status == 200 and r.read()
    outcome = req(subpath + "/test-delivery", dict(mode=mode, format=fmt))
    assert outcome["status"] == 200
    config = req(subpath + "/preview-config" + params)["preview"]
    assert (
        "REDACTED" in config
        and "192.0.2.12" not in config
        and "/routing/providers/" not in config
    )
req(subpath + "/rotate-link", {"confirmed": True})
for link in links:
    req(link, key=None, status=404, raw=True)
print(
    "PASS 10-12 real deduplication, quota, readiness, signed modes, redaction, rotation and revocation"
)
# Use a disposable draft catalog record to test all three reference classes.
product = sql(f"""WITH x AS (INSERT INTO portal.products(id,revision,slug,translations,scene,position,featured,listed)
 VALUES (gen_random_uuid(),1,'{prefix}','{{}}','daily',3,false,false) RETURNING id)
 INSERT INTO portal.plans(id,product_id,quota_gb,period_days,mbps,devices,regions,clients,group_code)
 SELECT gen_random_uuid(),id,100,30,30,2,'JP','Mihomo','{a["slug"]}' FROM x RETURNING id""")
conflict = json.loads(req(path, {}, method="DELETE", status=409))
assert all(
    conflict["references"][k]
    for k in ("routing_plans", "subscriptions", "commerce_plans")
)
req(path, {"migrate_to_group_id": 999999999}, method="DELETE", status=404)
assert req(path)["ref_counts"] == {
    "routing_plans": 1,
    "subscriptions": 1,
    "commerce_plans": 1,
}
req(path, {"migrate_to_group_id": b["id"]}, method="DELETE")
assert req(subpath)["node_group_ids"] == [b["id"]]
assert sql(f"SELECT group_code FROM portal.plans WHERE id='{product}'") == b["slug"]
assert req(other)["ref_counts"]["routing_plans"] == 1
assert (
    req("/routing/plans")[-1]["spec"]["proxyGroups"][0]["members"][0]["group_id"]
    == b["id"]
)
current = req("/routing/plans")[-1]
diff = req(api + "diff", dict(version=1))
assert (
    req(api + "rollback", approve(diff, current["revision"], version=1))["revision"]
    == current["revision"] + 1
)
req(other, dict(force_unbind=True), method="DELETE")
assert not req(subpath)["node_group_ids"]
assert sql(f"SELECT group_code='' FROM portal.plans WHERE id='{product}'") == "t"
assert (
    sql("SELECT count(*) FROM audit WHERE action='groupDelete' AND result=409") != "0"
)
req(subpath, {"confirm": prefix}, method="DELETE")
req(subpath, status=404)
req(root + "/" + str(c["id"]), {}, method="DELETE")
print(
    "PASS 409 details, all-class atomic migration, rollback, explicit unbind and audit"
)

# A new binding and unguarded deletion must have a serial outcome even when
# the group had zero references in both callers' initial snapshots.
from threading import Barrier
from urllib.error import HTTPError
from urllib.request import Request
from lab import admin, urlopen


def race(path, method, value, start):
    request = Request(
        hub + path,
        json.dumps(value).encode(),
        method=method,
        headers={
            "Authorization": "Bearer " + admin,
            "Content-Type": "application/json",
        },
    )
    start.wait(timeout=10)
    try:
        with urlopen(request, timeout=15) as response:
            return response.status, json.load(response)
    except HTTPError as err:
        return err.code, json.load(err)


for n in range(4):
    source = group("race" + str(n), member_ids=[jp])
    path = root + "/" + str(source["id"])
    start = Barrier(2)
    with ThreadPoolExecutor(2) as workers:
        one = workers.submit(race, path, "DELETE", {}, start)
        two = workers.submit(
            race,
            subs,
            "POST",
            dict(display_name=source["slug"], node_group_ids=[source["id"]]),
            start,
        )
        (deleted, body), (bound, details) = one.result(), two.result()
    assert (deleted, bound) in [(409, 200), (200, 409)]
    if bound == 200:
        assert body["references"]["subscriptions"][0]["id"] == details["id"]
        req(path, dict(force_unbind=True), method="DELETE")
        assert not req(subs + "/" + str(details["id"]))["node_group_ids"]
    else:
        req(path, status=404)
print("PASS four concurrent delete/bind races, no dangling assignments")
