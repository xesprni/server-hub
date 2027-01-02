"""Use an isolated lab with the neutral fixtures supplied by the caller."""

import copy
import hashlib
import json

from isolated import local_pg
from lab import prefix, req, role

local_pg()
catalog = req("/routing/sources")["items"]
source = next(r for r in catalog if r["name"] == "small")
id1 = source["id"]
actor = role("owner", ["routing", "subscriptions"])
other = role("other", ["routing"], [prefix + "other"])
reader = role("reader", ["routing-read"])


def build(paths, client="shadowrocket"):
    return {
        "client": client,
        "mode": "manual",
        "terminal": "Final",
        "sources": [
            {
                "id": id1,
                "items": [{"path": p, "enabled": True, "target": t} for p, t in paths],
            }
        ],
    }


def inspect(sp, **params):
    return req(
        "/routing/preview",
        {"spec": sp, "name": prefix, "group": prefix, "kind": "plan", **params},
        actor,
    )


def save(sp, preview, status=200):
    return req(
        "/routing/plans",
        {"spec": sp, "name": prefix, "group": prefix, "versions": preview["versions"]},
        actor,
        status=status,
    )


def package(sp):
    return {
        "schema": 1,
        "payload": sp,
        "sha256": hashlib.sha256(
            json.dumps(sp, sort_keys=True, separators=(",", ":")).encode()
        ).hexdigest(),
    }


def load(sp, who=actor, status=200):
    bundle = package(sp)
    return req(
        "/routing/import",
        {
            "package": bundle,
            "expected": bundle["sha256"],
            "confirmed": True,
            "group": prefix,
            "bindings": [id1],
        },
        who,
        status=status,
    )


def issue(plan, fmt, subscription=None):
    base = {
        "name": prefix,
        "plan": plan["id"],
        "kind": "merged" if subscription else "rules",
        "format": fmt,
        "subscription": subscription,
    }
    check = req("/routing/preview", base, actor)
    assert check["valid"]
    draft = dict(
        base, confirmed=True, versions=check["versions"], planRevision=plan["revision"]
    )
    if check.get("deliveryProof"):
        req("/routing/links", draft, actor, status=409)
        draft["review"] = check["deliveryProof"]
    item = req("/routing/links", draft, actor)
    return req(item["link"], key=None, raw=True).decode()


def clean_profile():
    return {
        "source": "example/local",
        "revision": "one",
        "license": "test",
        "exceptions": [{"condition": "DOMAIN,keep.example.test", "target": "DIRECT"}],
    }


sp = build([("a.list", "DIRECT"), ("b.list", "DIRECT")])
strict = inspect(sp)
assert strict["health"]["state"] == "blocked" and strict["unsupported"] == 2
assert not strict["health"]["formats"]
first, second = strict["adaptations"]["pending"]
assert first["id"] != second["id"]
bad = dict(sp, conversions={first["condition"]: "DOMAIN,unit1.invalid"})
assert not inspect(bad)["valid"]
bad = dict(sp, conversions={first["id"]: "DOMAIN-SUFFIX,invalid"})
assert not inspect(bad)["valid"]
sp["conversions"] = {first["id"]: "DOMAIN,unit1.invalid"}
assert inspect(sp)["unsupported"] == 1
sp["conversions"][second["id"]] = "DOMAIN,unit2.invalid"
proposal = inspect(sp)
assert not proposal["valid"] and proposal["reviewProof"]
save(sp, proposal, 409)
sp["accepted"] = proposal["reviewProof"]
v = inspect(sp)
assert (
    v["valid"] and v["health"]["state"] == "limited" and v["health"]["converted"] == 2
)
for edit in ["order", "target", "replacement", "terminal", "local", "outlet"]:
    test = copy.deepcopy(sp)
    items = test["sources"][0]["items"]
    if edit == "order":
        items.reverse()
    elif edit == "target":
        items[0]["target"] = "Default"
    elif edit == "replacement":
        test["conversions"][first["id"]] = "DOMAIN,unit5.invalid"
    elif edit == "terminal":
        test["terminal"] = "DIRECT"
    elif edit == "outlet":
        test["targets"] = {"Default": "REJECT"}
    else:
        test["rules"] = [
            {
                "id": "mine",
                "value": "test.invalid",
                "type": "DOMAIN",
                "enabled": True,
                "target": "DIRECT",
            }
        ]
    result = inspect(test)
    assert not result["valid"], edit
    save(test, result, 409)
plan = save(sp, v)
assert plan["spec"]["accepted"] != sp["accepted"]
assert not inspect(sp, name=prefix + "another")["valid"]
a = req("/routing/preview", {"plan": plan["id"], "kind": "plan"}, other, status=403)
b = req("/routing/preview", {"plan": 99999999, "kind": "plan"}, other, status=403)
assert a == b
assert "unit2.invalid" in issue(plan, "list")
print(
    "PASS scoped replacements, old literal keys blocked, six context changes, existence and delivery checks"
)

sp = build([("wide.list", "DIRECT"), ("specific.list", "Default")], "mihomo")
conflict = inspect(sp)
assert not conflict["valid"]
hit = next(
    c for c in conflict["conflicts"] if c["condition"] == "DOMAIN,a.example.test"
)
sp["decisions"] = {hit["condition"]: conflict["parts"][hit["origins"][-1]]["choice"]}
v = inspect(sp)
assert (
    v["valid"]
    and v["trace"][0]["condition"] == hit["condition"]
    and v["trace"][0]["target"] == "Default"
)
sp["rejectQuic"] = True
sp["rules"] = [
    {
        "id": "mine",
        "value": "own.invalid",
        "type": "DOMAIN",
        "enabled": True,
        "target": "DIRECT",
    }
]
v = inspect(sp)
p = req(
    "/routing/plans",
    {
        "spec": sp,
        "name": prefix + "overlap",
        "group": prefix,
        "versions": v["versions"],
    },
    actor,
)
n = req(
    "/nodes", {"grp": prefix, "name": prefix, "port": 31788, "address": "127.0.0.1"}
)
sub = req("/subscriptions", {"name": prefix, "nodes": [n["id"]]})
body = issue(p, "yaml", sub["id"])
lines = body.split("\nrules:\n")[1].splitlines()
assert "source--2" in lines[0] and "DST-PORT,443" in lines[1] and "Default" in lines[2]
print("PASS explicit cross-type decision precedes suffix, local rule precedes UDP")

sp = build([("ip.list", "REJECT")])
sp["profile"] = clean_profile()
load(sp, reader, 403)
load(dict(sp, script="invalid"), actor, 400)
malformed = copy.deepcopy(sp)
malformed["profile"]["exceptions"][0]["condition"] = "DOMAIN,example.test\n[Script]"
load(malformed, actor, 400)
load(dict(sp, terminalCoverage=True), actor, 400)
bundle = package(sp)
req(
    "/routing/import",
    {
        "package": bundle,
        "expected": "0" * 64,
        "confirmed": True,
        "group": prefix,
        "bindings": [id1],
    },
    actor,
    status=400,
)
sp = load(sp)


def module(sp, tag):
    v = inspect(sp)
    p = req(
        "/routing/plans",
        {"spec": sp, "name": prefix + tag, "group": prefix, "versions": v["versions"]},
        actor,
    )
    return issue(p, "module")


body = module(sp, "ip")
assert (
    "IP6-CIDR,2001:db8::/32,REJECT,no-resolve" in body
    and "IP-CIDR,192.0.2.0/24,REJECT,no-resolve" in body
)
sp["telemetry"] = True
body = module(sp, "guarded")
assert (
    "IP6-CIDR,2001:db8::/32,no-resolve" in body and "DOMAIN,keep.example.test" in body
)
sp["sources"][0]["items"][0]["path"] = "large.list"
body = module(sp, "large")
assert body.count(",REJECT\n") == 100000 and len(body) < 12 * 1024 * 1024
print(
    "PASS explicit authenticated import, hostile input refusal, IP families, guarded and 100k module",
    len(body),
)
