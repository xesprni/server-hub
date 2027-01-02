"""Policy transitions, using only an isolated, populated routing lab."""

import os
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from time import sleep

from group_ack_fixture import block_plan_writes
from isolated import local_pg
from lab import prefix, req, role
from portal_db import sql

assert __debug__ and local_pg() and os.environ["LAB_DB"].startswith("hub-lab-layer-p1-")
base = req("/routing/plans")[0]
assert base["spec"]["client"] == "mihomo"
direct = {"kind": "builtin", "value": "DIRECT"}
reject = {"kind": "builtin", "value": "REJECT"}
child = {"kind": "group", "groupId": "Kid"}
alt = {"kind": "group", "groupId": "Default"}
miss = {
    "kind": "filter",
    "field": "name",
    "mode": "keyword",
    "include": [prefix + "miss"],
    "exclude": [],
    "sort": "id-asc",
}


def group(name, *members, disabled=False):
    return {
        "id": name,
        "name": name,
        "type": "select",
        "members": list(members),
        "disabled": disabled,
    }


def create(label, extra=(), scope=None):
    s = deepcopy(base["spec"])
    s["proxyGroups"].extend([group("Kid", alt), *extra])
    if scope:
        s["node_group_ids"] = [scope]
    candidate = {"spec": s, "name": prefix + label, "group": base["group"]}
    check = req("/routing/preview", dict(candidate, kind="plan"))
    assert check["valid"]
    return req("/routing/plans", dict(candidate, versions=check["versions"]))


def url(plan, op):
    return f"/api/routing/plans/{plan['id']}/{op}"


def patch(candidate, live=False, status=200, **kwargs):
    if live:
        path = "/routing/plans/" + str(candidate["id"])
        preview = req("/routing/preview", dict(candidate, kind="plan"))
        assert preview["valid"]
        kwargs.update(
            versions=preview["versions"], groupProof=preview.get("groupProof")
        )
    else:
        path = url(candidate, "draft")
    return req(path, dict(candidate, **kwargs), method="PATCH", status=status)


def history(plan):
    return req(url(plan, "history"))


def retire(plan, delete=False):
    result = deepcopy(plan)
    groups = result["spec"]["proxyGroups"]
    kid = next(g for g in groups if g["id"] == "Kid")
    if delete:
        groups.remove(kid)
    else:
        kid["disabled"] = True
    return result


def parent(plan):
    return next(g for g in plan["spec"]["proxyGroups"] if g["id"] == "Parent")


def denied(candidate, live=False, **kwargs):
    before = history(candidate)
    patch(candidate, live, 409, **kwargs)
    assert history(candidate) == before
    if live:
        saved = next(p for p in req("/routing/plans") if p["id"] == candidate["id"])
        assert saved["revision"] == candidate["revision"]


def protect_profile():
    p = create("profile")
    for layer in ["guards", "exceptions", "before", "bypass", "after"]:
        # A draft awaiting import can store all five layers. A distribution
        # forbids the after layer, so also exercise it in the legacy format.
        s = deepcopy(p["spec"])
        s.pop("distribution")
        s.pop("policy")
        s["sources"] = [
            {
                "id": s["sources"][0]["id"],
                "items": [{"path": "telegram", "target": "Default", "enabled": True}],
            }
        ]
        s["profile"] = {"source": "lab", "revision": "one", "license": "example"}
        s["profile"][layer] = [
            {"target": "Kid", "condition": "DOMAIN,kept.example"},
            {"target": "Default", "condition": "DOMAIN,next.example"},
        ]
        s["proxyGroups"] = [
            dict(group(g["id"], direct), name=g["name"]) for g in s["proxyGroups"]
        ]
        d = history(p)["draft"]
        saved = patch(dict(p, spec=s), draft_revision=d["revision"] if d else 0)
        rev = saved["revision"]
        good = retire(saved["body"])
        good["spec"]["profile"][layer][0]["target"] = "Default"
        for change in ["shift", "predicate", "transport", "udpOnly"]:
            bad = deepcopy(good)
            rows = bad["spec"]["profile"][layer]
            if change == "shift":
                rows.pop(0)
            elif change == "predicate":
                rows[0]["condition"] = "DOMAIN,changed.example"
            elif layer != "exceptions":
                if change == "udpOnly":
                    rows[0].update(target="REJECT", udpOnly=True)
                else:
                    rows[0]["udp"] = True
            else:
                continue
            denied(bad, draft_revision=rev)
        assert patch(good, draft_revision=rev)["revision"] == rev + 1
    print(
        "PASS protected identity in five layers, removal, predicate, transport and valid redirects"
    )


def parent_guards():
    for live in (False, True):
        for delete in (False, True):
            p = create(
                "parent" + str(live) + str(delete), [group("Parent", child, reject)]
            )
            g = retire(p, delete)
            parent(g)["members"] = [reject]
            denied(g, live, confirmDirect=True)
            parent(g)["members"] = [direct, reject]
            denied(g, live)
            r = patch(g, live, confirmDirect=True)
            assert parent(r if live else r["body"])["members"] == [direct, reject]
            assert history(p)["versions"][0]["revision"] == (2 if live else 1)
    print(
        "PASS draft and live edits both enforce DIRECT and REJECT for deletion and disable"
    )

    for live in (False, True):
        p = create("redirect" + str(live))
        g = deepcopy(p)
        s = g["spec"]
        next(x for x in s["proxyGroups"] if x["id"] == "DirectFirst")["disabled"] = True
        for row in s["distribution"]["profile"]["before"]:
            if row["target"] == "DirectFirst":
                row["target"] = "DIRECT"
        for source in s["sources"]:
            for item in source["items"]:
                if item["target"] == "DirectFirst":
                    item["target"] = "DIRECT"
        denied(g, live)
        bad = deepcopy(g)
        rows = bad["spec"]["distribution"]["profile"]["before"]
        rows.pop(next(i for i, r in enumerate(rows) if "linuxdo.org" in r["condition"]))
        denied(bad, live, confirmDirect=True)
        assert patch(g, live, confirmDirect=True)
    print(
        "PASS both paths protect native inline predicates and require confirmation for rule DIRECT"
    )


def dynamic():
    empty = req("/api/node-groups", {"name": prefix, "slug": prefix})["id"]
    for inactive in (False, True):
        p = create(
            "vacant" + str(inactive),
            [
                group("Parent", miss, child, reject, disabled=inactive),
                group("OtherVacant", miss),
            ],
            empty,
        )
        g = retire(p)
        for tail in [[], [reject]]:
            parent(g)["members"] = [miss] + tail
            denied(g)
            d = req(url(p, "diff"), dict(g, policyChange=True))
            assert d["policyError"] in ("empty-group", "reject-becomes-primary")
        parent(g)["members"] = [miss, alt]
        assert patch(g)["body"]["spec"] == g["spec"]
    p = create("restricted", [group("Parent", miss, child, reject)])
    actor = role("routing", ["routing"], [p["group"]])
    g = retire(p)
    parent(g)["members"] = [miss, reject]
    req(url(p, "draft"), g, actor, method="PATCH", status=403)
    assert not history(p)["draft"]
    print(
        "PASS empty ready roster, inactive and active parents, unrelated pool, denied node access"
    )


def drift():
    n = req(
        "/nodes",
        {
            "name": prefix + "check",
            "grp": base["group"],
            "address": "192.0.2.88",
            "port": 443,
        },
    )["id"]
    source = int(base["spec"]["sources"][0]["id"])
    for kind in ("nodes", "sources", "plan", "draft", "live"):
        p = create("concurrent" + kind)
        pid = int(p["id"])
        g = retire(p)
        with ThreadPoolExecutor(1) as worker:
            with block_plan_writes() as owner:
                job = worker.submit(patch, g, kind == "live", 409, policyChange=True)
                for _ in range(55):
                    if (
                        sql(
                            f"SELECT EXISTS(SELECT FROM pg_stat_activity WHERE usename='hub_app' AND {owner}=ANY(pg_blocking_pids(pid)))"
                        )
                        == "t"
                    ):
                        break
                    assert not job.done()
                    sleep(0.05)
                else:
                    raise AssertionError("mutation did not reach lock")
                if kind in ("nodes", "live"):
                    sql(f"UPDATE nodes SET name=name||'a' WHERE id={n}")
                elif kind == "sources":
                    sql(
                        f"UPDATE routing_sources SET revision=revision+1 WHERE id={source}"
                    )
                elif kind == "plan":
                    sql(f"UPDATE routing_plans SET revision=revision+1 WHERE id={pid}")
                else:
                    sql(f"""INSERT INTO routing_drafts(plan,revision,body,editor)
                        SELECT id,1,jsonb_build_object('id',id,'name',name,'group',grp,
                        'spec',spec,'revision',revision,'enabled',enabled),'fixture'
                        FROM routing_plans WHERE id={pid}""")
            job.result()
        h = history(p)
        assert bool(h["draft"]) == (kind == "draft")
        assert h["versions"][0]["revision"] == (2 if kind == "plan" else 1)
        if h["draft"]:
            assert h["draft"]["body"]["spec"] == p["spec"]
        elif kind != "plan":
            assert patch(g, live=kind == "live")
    print(
        "PASS real lock waits, node, source, plan and draft drift, rejected writes and fresh retry"
    )


def stamps():
    p = create("stamp")
    g = retire(p)
    approval = req(url(p, "diff"), dict(g, policyChange=True))
    stamp = approval["policyStamp"]
    assert not approval["policyError"]
    other = role("stamp", ["routing", "nodes"], [p["group"]])
    req(
        url(p, "draft"),
        dict(g, policyChange=True, policyStamp=stamp),
        other,
        method="PATCH",
        status=409,
    )
    assert not history(p)["draft"]
    denied(dict(g, name=prefix + "changed"), policyStamp=stamp, policyChange=True)
    saved = patch(g, policyChange=True, policyStamp=stamp)
    assert saved["body"]["spec"] == g["spec"]
    undo = {
        "undoToPublished": True,
        "draftUpdatedAt": saved["updated_at"],
        "draft_revision": saved["revision"],
    }
    assert patch(p, **undo) is None
    assert not history(p)["draft"]
    # A re-created draft can reuse a numeric revision. The prior receipt
    # must not be able to clear a different editor's work.
    second = patch(dict(p, name=prefix + "later"))
    assert second["updated_at"] != saved["updated_at"]
    denied(p, **undo)
    assert history(p)["draft"] == second
    same = create("noop")
    d = patch(same)
    diff = req(url(same, "diff"), {})
    assert not diff["changes"]
    req(
        url(same, "publish"),
        {
            "revision": same["revision"],
            "draft_revision": d["revision"],
            "digest": diff["digest"],
            "versions": diff["versions"],
            "groupProof": diff["groupProof"],
            "confirmed": True,
        },
        status=409,
    )
    assert history(same)["draft"] == d and history(same)["versions"][0]["revision"] == 1
    print(
        "PASS actor and proposal binding, clean undo, stale receipt rejection and no empty publication"
    )


if __name__ == "__main__":
    protect_profile()
    parent_guards()
    dynamic()
    drift()
    stamps()
