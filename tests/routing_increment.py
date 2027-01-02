"""Run against an isolated synchronized Hub. Never print a delivery URL."""

from copy import deepcopy
import json
import os

import yaml
from isolated import local_pg
from lab import hub, prefix, req, role, urlopen
from portal_db import sql

assert __debug__ and local_pg() and os.environ["LAB_DB"].startswith("hub-lab-layer-p1-")
assert sum(s["state"] == "ready" for s in req("/routing/sources")["items"]) == 20
groups = "/api/node-groups"
subs = "/api/subscriptions"
base = req("/routing/plans")[0]


def group(name, **kw):
    return req(groups, dict(name=name, slug=prefix + name, **kw))


def url(g):
    return groups + "/" + str(g["id"])


def node(tag, area):
    return req(
        "/nodes",
        dict(
            name=prefix + "-" + tag,
            grp=prefix + "-foreign",
            address="192.0.2.45",
            port=8443,
            region_code=area,
        ),
    )["id"]


def plan(name, ids=()):
    spec = deepcopy(base["spec"])
    spec["node_group_ids"] = list(ids)
    candidate = dict(group=base["group"], enabled=True, spec=spec, name=prefix + name)
    report = req("/routing/preview", dict(candidate, kind="plan"))
    assert report["valid"]
    return req("/routing/plans", dict(candidate, versions=report["versions"]))


def api(p):
    return "/api/routing/plans/" + str(p["id"]) + "/"


def loaded(p):
    return next(x for x in req("/routing/plans") if x["id"] == p["id"])


def routed(p, g, n):
    sub = req(
        subs,
        dict(
            display_name=prefix + "-delivery",
            node_group_ids=[g["id"]],
            explicit_node_ids=[n],
            delivery_mode="routing",
            routing_plan_id=p["id"],
        ),
    )
    return subs + "/" + str(sub["id"])


def checked(path):
    address = req(path + "/delivery?mode=routing&format=yaml&reveal=true")["link"]
    assert address.startswith(hub + "/routing/download/")
    with urlopen(address, timeout=15) as response:
        assert response.status == 200
        return yaml.safe_load(response.read())


jp = node("JP", "JP")
hk = node("HK", "HK")
extra = node("US", "US")
first = group("east", member_ids=[jp])
second = group("west", member_ids=[hk])
limited = plan("scoped", [first["id"], second["id"]])
path = routed(limited, first, extra)
report = req(
    subs + "/preview-coverage",
    dict(
        node_group_ids=[first["id"]],
        explicit_node_ids=[extra],
        routing_plan_id=limited["id"],
    ),
)
assert report["total_count"] == 2 and report["eligible_count"] == 1
counts = {g["id"]: g["count"] for g in report["coverage"]}
assert counts["JP"] == 1 and counts["HK"] == 0 and counts["US"] == 0
doc = checked(path)
assert [n["name"] for n in doc["proxies"]] == [prefix + "-JP-" + str(jp)]
preview = req(api(limited) + "diff", {})
assert len(yaml.safe_load(preview["preview"])["proxies"]) == 2
assert all("192.0.2." not in text for text in [preview["preview"], json.dumps(report)])
for mode, fmt, n, rules in [
    ("routing", "yaml", 1, len(doc["rules"])),
    ("nodes_only", "clashmeta", 2, 0),
]:
    stats = req(path + "/test-delivery", dict(mode=mode, format=fmt))
    assert (
        stats["status"] == 200
        and stats["node_count"] == n
        and stats["rule_count"] == rules
    )
shadow = next(
    p
    for p in req("/routing/plans")
    if p["spec"]["client"] == "shadowrocket" and p["spec"].get("proxyGroups")
)
shadow_path = routed(shadow, first, hk)
preview = req(shadow_path + "/preview-config?mode=routing&format=conf")["preview"]
conf_rules = preview.split("[Rule]\n", 1)[1].split("\n[", 1)[0].splitlines()
stats = req(shadow_path + "/test-delivery", dict(mode="routing", format="conf"))
assert stats["node_count"] == 2 and stats["rule_count"] == sum(
    bool(r.strip()) and not r.startswith(("#", ";")) for r in conf_rules
)
print("PASS both renderers report exact node and top-level rule counts")
scoped = role("scoped", ["routing", "subscriptions", "nodes"], ["default"])
phys = role("physical", ["routing", "subscriptions", "nodes"], [prefix + "-foreign"])
assert not req(
    "/routing/eligible?group=default&subscription=" + path.split("/")[-1], key=scoped
)
req("/routing/eligible?group=default", key=phys, status=403)
req(api(limited) + "history", key=scoped, status=403)
req(api(limited) + "diff", {}, key=scoped, status=403)
req(path + "/delivery?reveal=true", key=scoped, status=403)
req(api(limited) + "simulate-match", dict(target="api.anthropic.com"), phys, status=403)
print(
    "PASS cross-grp coverage, Studio, exact plan intersection, bare and merged counts and RBAC denials"
)

# The legacy, non-graph preview masks addresses and names before rendering.
# The subscription grants JP/US, the plan allows JP/HK. Only JP may survive.
sid = int(path.rsplit("/", 1)[1])
source = next(
    s for s in req("/routing/sources")["items"] if s["origin"]["adapter"] == "v2fly"
)
binding = {"path": "telegram", "target": "DIRECT", "enabled": True}
legacy = {
    "name": prefix + "legacy",
    "group": base["group"],
    "spec": {
        "mode": "manual",
        "client": "mihomo",
        "terminal": "Final",
        "node_group_ids": [first["id"], second["id"]],
        "sources": [{"id": source["id"], "items": [binding]}],
    },
}
approval = req("/routing/preview", dict(legacy, kind="plan"))
assert approval["valid"]
saved = req("/routing/plans", dict(legacy, versions=approval["versions"]))
assert "proxyGroups" not in saved["spec"]
merged = {
    "kind": "merged",
    "plan": saved["id"],
    "format": "yaml",
    "subscription": sid,
    "name": legacy["name"],
}
result = req("/routing/preview", merged)
assert (
    result["valid"] and result["health"]["state"] == "ready" and result["deliveryProof"]
)
masked = yaml.safe_load(result["preview"])["proxies"]
assert len(masked) == 1 and masked[0]["name"] == "redacted-0"
assert (
    masked[0]["server"] == "redacted.invalid" and "group_ids" not in result["preview"]
)
ticket = req(
    "/routing/links",
    dict(
        merged,
        confirmed=True,
        planRevision=saved["revision"],
        versions=result["versions"],
        review=result["deliveryProof"],
    ),
)
actual = yaml.safe_load(req(ticket["link"], key=None, raw=True))["proxies"]
assert [n["name"] for n in actual] == [prefix + "-JP-" + str(jp)]
outside = req("/subscriptions", {"name": prefix + "us", "nodes": [extra]})
for args, actor in [
    (dict(merged, subscription=outside["id"]), {}),
    (merged, {"key": scoped}),
]:
    blocked = req("/routing/preview", args, **actor)
    assert (
        not blocked["valid"]
        and "deliveryProof" not in blocked
        and "preview" not in blocked
    )
print("PASS legacy merged preview signs only a nonempty authorized intersection")

# Reject a restricted actor before simulation resolves the bound roster.
bound = plan("bound")
bound["spec"]["groupSubscription"] = sid
simulate = api(bound) + "simulate-match"
target = {"target": "api.anthropic.com"}
req(simulate, dict(bound, **target), scoped, status=403)
approval = req("/routing/preview", dict(bound, kind="plan"))
req(
    "/routing/plans/" + str(bound["id"]),
    dict(bound, versions=approval["versions"], groupProof=approval["groupProof"]),
    method="PATCH",
)
req(simulate, target, scoped, status=403)
assert req(simulate, target)["layer"] == "upstream"
print(
    "PASS restricted simulation denied for supplied and persisted subscription bindings"
)

candidate = deepcopy(limited)
rules = candidate["spec"]


def custom(id, typ, value, dest):
    return dict(id=id, type=typ, value=value, target=dest, enabled=True)


rules["rules"] = [
    custom("skip", "DOMAIN", "Off.Example.org", "DIRECT") | dict(enabled=False),
    custom("local", "DOMAIN-SUFFIX", "My.Example.ORG", "DIRECT"),
]
rules["additions"] = [custom("added", "DOMAIN", "Api.SAMPLE.org", "REJECT")]
for target, layer, identity in [
    ("APP.my.EXAMPLE.ORG.", "local", "local"),
    ("api.sample.org", "addition", "added"),
    ("test.stun.example", "guard", "DOMAIN-KEYWORD,stun"),
    ("api.anthropic.com", "upstream", "local/routing/claude"),
    ("192.168.1.1", "upstream", "local/networks/special-use"),
]:
    hit = req(api(limited) + "simulate-match", dict(candidate, target=target))
    assert (hit["layer"], hit["id"]) == (layer, identity), (
        target,
        hit["layer"],
        hit["id"],
    )
    assert hit["index"] > 0
    if layer == "local":
        assert hit["index"] == 1
    elif layer == "addition":
        assert hit["index"] == 2
    else:
        assert hit["index"] > 2
rules["additions"].append(custom("shadow", "DOMAIN", "A.MY.example.org", "REJECT"))
bad = req("/routing/preview", dict(candidate, kind="plan"))
assert any(c.get("kind") == "shadowed" for c in bad["conflicts"])
req(
    "/routing/plans/" + str(limited["id"]),
    dict(candidate, versions=bad["versions"]),
    method="PATCH",
    status=409,
)
assert loaded(limited)["revision"] == limited["revision"]
print(
    "PASS case-insensitive local/addition, generated guard, physical provider id and legacy conflict gate"
)

# Test both current and draft policies. Do not leave an active group that
# silently switches to REJECT when its preferred explicit roster is removed.
for fallback in ("reject", "empty", "unmatched", "matched", "filter"):
    item = group("caller" + fallback, member_ids=[jp])
    p = plan("direct" + fallback, [item["id"], second["id"]])
    first_group = p["spec"]["proxyGroups"][0]
    first_group["members"] = [{"kind": "node_group", "group_id": item["id"]}]
    if fallback == "filter":
        # Same scope, but only the control keeps the default include-all selectors.
        control = plan("defaultPools", [item["id"], second["id"]])
        first_group.update(includeAll=False, members=[])
    if fallback in ("unmatched", "matched", "filter"):
        first_group["members"].append(
            dict(
                kind="filter",
                field="region",
                mode="keyword",
                include=["HK" if fallback == "matched" else "JP"],
                exclude=[],
                sort="id-asc",
            )
        )
    if fallback != "empty":
        first_group["members"].append({"kind": "builtin", "value": "REJECT"})
    approval = req("/routing/preview", dict(p, kind="plan"))
    saved = req(
        "/routing/plans/" + str(p["id"]),
        dict(p, versions=approval["versions"]),
        method="PATCH",
    )
    req(api(p) + "draft", saved, method="PATCH")
    if fallback == "filter":
        before = req(api(p) + "diff", {})["resolution"]["groups"][0]
        assert before["ordered"] == [prefix + "-JP-" + str(jp), "REJECT"]
    req(url(item), dict(force_unbind=True), method="DELETE")
    assert loaded(p)["enabled"] == (fallback == "matched")
    assert req(api(p) + "history")["draft"]["body"]["enabled"] == (
        fallback == "matched"
    )
    assert loaded(p)["spec"]["node_group_ids"] == [second["id"]]
    if fallback == "filter":
        kept = loaded(control)
        assert kept["enabled"] and kept["spec"]["node_group_ids"] == [second["id"]]
        region = next(g for g in kept["spec"]["proxyGroups"] if g["id"] == "JP")
        assert region["includeAll"]
        config = yaml.safe_load(req(api(control) + "diff", {})["preview"])
        pool = next(g for g in config["proxy-groups"] if g["name"] == region["name"])
        assert pool["include-all"] and pool["empty-fallback"] == "REJECT"
        print("PASS JP filter lost its grant, default include-all pools remain enabled")
draft_only = group("draft")
p = plan("remove")
p["spec"]["node_group_ids"] = [draft_only["id"]]
req(api(p) + "draft", p, method="PATCH")
req(api(p) + "history", key=scoped, status=403)
req(
    "/routing/plans/" + str(p["id"]) + "/delete",
    dict(name=p["name"], confirmed=True, revision=p["revision"]),
)
assert sql(f"SELECT count(*) FROM routing_drafts WHERE plan={p['id']}") == "0"
assert req(url(draft_only))["ref_counts"]["routing_plans"] == 0
# A stale draft left by an older writer must not participate in rebind.
sql(f"""INSERT INTO routing_drafts(plan,revision,body,editor)
  VALUES({p["id"]},1,jsonb_build_object('spec',jsonb_build_object('node_group_ids',jsonb_build_array({draft_only["id"]}))),'fixture')""")
assert req(url(draft_only))["ref_counts"]["routing_plans"] == 0
req(url(draft_only), {}, method="DELETE")
sql(f"DELETE FROM routing_drafts WHERE plan={p['id']}")
print(
    "PASS force-unbind disables unsafe published and draft policies, no orphan draft or history leak"
)

manual = group("manual")
dynamic = group(
    "dynamic", match_mode="rule", rule_filter=dict(keyword=prefix, regions=["KR"])
)
before = dynamic["revision"]
patch = req(
    url(dynamic),
    dict(rule_filter={"keyword": prefix + "-KR"}, revision=before),
    method="PATCH",
)
assert patch["rule_filter"]["regions"] == ["KR"]
req(
    url(dynamic) + "/members/batch",
    dict(add_node_ids=[jp], revision=before),
    status=409,
)
req(url(dynamic), dict(rule_filter={"regions": ["KR", "SG"]}), method="PATCH")
assert req(url(dynamic))["rule_filter"]["keyword"] == prefix + "-KR"


def subscribe(g):
    return (
        subs
        + "/"
        + str(
            req(
                subs,
                dict(
                    display_name=prefix + g["slug"],
                    node_group_ids=[g["id"]],
                    explicit_node_ids=[hk],
                ),
            )["id"]
        )
    )


left, right = subscribe(manual), subscribe(dynamic)


def times():
    return req(left)["changed"], req(right)["changed"]


start = times()
kr = node("KR", "KR")
one = times()
assert one[0] == start[0] and one[1] > start[1]
req("/nodes/" + str(kr), dict(add_group_ids=[manual["id"]]), method="PATCH")
two = times()
assert two[0] > one[0] and two[1] == one[1]
req("/nodes/" + str(kr), dict(region_code="DE"), method="PATCH")
three = times()
assert three[0] == two[0] and three[1] > two[1]
req("/nodes/" + str(kr), dict(region_code="KR"), method="PATCH")
four = times()
assert four[1] > three[1]
req("/nodes/" + str(kr) + "/revoke", {})
assert all(a > b for a, b in zip(times(), four))
for g in [manual, dynamic]:
    assert req(url(g))["total_count"] == 0 and not req(url(g))["member_ids"]
assert kr not in [x["id"] for x in req("/api/nodes?unassigned=true")]
assert kr not in req(left)["nodes"] and kr not in req(right)["nodes"]
print(
    "PASS partial rule patch, stale batch, insert/assign/edit/revoke changed, both roster branches exclude revoked"
)

ref = group("only", member_ids=[jp])
only = subscribe(ref)
key = only.split("/")[-1]
req("/subscriptions/" + key, dict(groups=[ref["slug"]], nodes=[]), method="PATCH")
assert req(url(ref))["references"]["subscriptions"][0]["only"]
req(only, dict(confirm=req(only)["display_name"]), method="DELETE")
for op in ["rotate-link", "rotate-credential"]:
    req("/subscriptions/" + key + "/" + op, {}, status=404)
assert (
    sql(
        "SELECT reloptions @> ARRAY['security_barrier=true'] FROM pg_class WHERE oid='public.node_group_roster'::regclass"
    )
    == "t"
)
assert (
    sql(
        "SELECT count(*) FROM information_schema.role_table_grants WHERE table_name='node_group_roster' AND grantee='PUBLIC'"
    )
    == "0"
)
assert (
    sql(
        "SELECT count(*) FROM pg_constraint WHERE conrelid IN ('public.subscription_profiles'::regclass,'public.routing_revisions'::regclass,'public.routing_drafts'::regclass,'public.node_group_members'::regclass,'public.subscription_resyncs'::regclass) AND contype='f' AND confdeltype IN ('c','r')"
    )
    == "9"
)
for field, value in [("slug", "'../bad'"), ("color", "'#zzz'"), ("revision", "0")]:
    sql(
        f"""DO $$BEGIN UPDATE node_groups SET {field}={value} WHERE id={ref["id"]}; RAISE EXCEPTION 'constraint missing'; EXCEPTION WHEN check_violation THEN NULL; END$$"""
    )
print(
    "PASS only-source dedup, both retired rotation routes 404, view ACL, nine delete policies and check constraints"
)
