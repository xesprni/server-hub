"""Exercise live edits and Studio preflights in the disposable routing lab."""

from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
from time import sleep

from group_ack_fixture import block_plan_writes
from routing_transition import (
    alt,
    base,
    child,
    create,
    denied,
    direct,
    group,
    history,
    miss,
    parent,
    patch,
    prefix,
    reject,
    req,
    retire,
    sql,
    url,
)


def active(p):
    return next(x for x in req("/routing/plans") if x["id"] == p["id"])


def direct_edit():
    for remove in (False, True):
        p = create("edit" + str(remove), [group("Parent", child, reject)])
        saved = patch(dict(p, name=prefix + "draft"))
        good = retire(p, remove)
        parent(good)["members"] = [alt, reject]
        assert "draft_revision" not in good and "draftUpdatedAt" not in good
        for members in ([reject], [direct, reject]):
            bad = deepcopy(good)
            parent(bad)["members"] = members
            denied(bad, live=True)
        # Studio still compares both the draft and live versions.
        denied(good)
        denied(good, draft_revision=saved["revision"], draftUpdatedAt="stale")
        stale = dict(good, revision=p["revision"] - 1)
        patch(stale, live=True, status=409)
        assert history(p)["draft"] == saved and active(p)["spec"] == p["spec"]
        updated = patch(good, live=True)
        assert updated["revision"] == p["revision"] + 1
        assert updated["spec"] == good["spec"] and not history(p)["draft"]
    print(
        "PASS live disable and removal ignore the draft, unsafe or stale edits preserve both records"
    )


def draft_race():
    p = create("race")
    patch(dict(p, name=prefix + "local"))
    with ThreadPoolExecutor(1) as worker:
        with block_plan_writes() as owner:
            job = worker.submit(patch, retire(p), True)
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
                raise AssertionError("live edit never reached the mutation lock")
            sql(
                f"UPDATE routing_drafts SET revision=revision+1, updated_at=now() WHERE plan={int(p['id'])}"
            )
        assert job.result()["revision"] == p["revision"] + 1
    assert not history(p)["draft"]
    print(
        "PASS a draft-only revision change during the live edit lock wait does not invalidate the live stamp"
    )


def repeated_predicate():
    for live in (False, True):
        spec = deepcopy(base["spec"])
        spec["proxyGroups"].append(group("Kid", alt))
        rows = spec["distribution"]["profile"]["before"]
        rule = {"condition": "DOMAIN,pair.example", "target": "Kid", "udp": True}
        rows[:0] = [rule, dict(rule, target="Default")]
        candidate = {
            "spec": spec,
            "group": base["group"],
            "name": prefix + "pair" + str(live),
        }
        approved = req("/routing/preview", dict(candidate, kind="plan"))
        assert approved["valid"]
        p = req("/routing/plans", dict(candidate, versions=approved["versions"]))
        bad = retire(p)
        bad["spec"]["distribution"]["profile"]["before"].pop(0)
        denied(bad, live)
        assert active(p)["spec"] == p["spec"] and not history(p)["draft"]
        good = retire(p)
        good["spec"]["distribution"]["profile"]["before"][0]["target"] = "Default"
        result = patch(good, live)
        assert (result if live else result["body"])["spec"] == good["spec"]
    print(
        "PASS duplicate inline deletion blocked and position-preserving reroute accepted in draft and live edits"
    )


def checked(p, revision=0):
    args = {"draft_revision": revision, "policyChange": True}
    report = req(url(p, "diff"), dict(p, **args))
    assert not report["policyError"] and report["resolution"]["structureValid"], (
        report["policyError"],
        [e["code"] for e in report["resolution"]["errors"]],
    )
    saved = patch(p, policyStamp=report["policyStamp"], **args)
    assert saved["revision"] == revision + 1
    return saved


def reactivate():
    empty = req(
        "/api/node-groups", {"name": prefix + "Empty", "slug": prefix + "-empty"}
    )["id"]
    p = create("reactivate", [group("Regional", miss)], empty)
    off = deepcopy(p)
    off["spec"]["proxyGroups"][-1]["disabled"] = True
    first = checked(off)
    assert checked(p, first["revision"])["body"]["spec"] == p["spec"]
    print("PASS zero authorized nodes: filter-only group disabled then re-enabled")


def materialize():
    empty = req(
        "/api/node-groups", {"name": prefix + "Legacy", "slug": prefix + "-legacy"}
    )["id"]
    spec = {
        "mode": "manual",
        "client": "mihomo",
        "terminal": "Final",
        "node_group_ids": [empty],
        "sources": [
            {
                "id": base["spec"]["sources"][0]["id"],
                "items": [{"path": "telegram", "enabled": True, "target": "DIRECT"}],
            }
        ],
    }
    c = {"name": prefix + "legacy", "group": base["group"], "spec": spec}
    preview = req("/routing/preview", dict(c, kind="plan"))
    assert preview["valid"]
    p = req("/routing/plans", dict(c, versions=preview["versions"]))
    assert "proxyGroups" not in p["spec"]
    p["spec"]["proxyGroups"] = [
        group("All", dict(miss, include=[])),
        group("Default", {"kind": "group", "groupId": "All"}),
        dict(group("Final", alt), name="Fallback route"),
        group("AI", alt, disabled=True),
    ]
    bad = deepcopy(p)
    bad["spec"]["proxyGroups"][0]["members"] = []
    denied(bad, policyChange=True)
    assert checked(p)["body"]["spec"]["proxyGroups"][-1]["disabled"]
    print(
        "PASS zero authorized nodes: legacy selectors materialize but structural emptiness is rejected"
    )


def partial():
    p = create(
        "partial", [group("Parent", miss, child, reject), group("Regional", miss)]
    )
    initial = req(url(p, "diff"), p)
    assert initial["resolution"]["authorized"]
    assert {"code": "empty-group", "group": "Regional"} in initial["resolution"][
        "errors"
    ]
    good = retire(p)
    for tail in [[], [reject]]:
        bad = deepcopy(good)
        parent(bad)["members"] = [miss, *tail]
        denied(bad, policyChange=True)
    parent(good)["members"] = [miss, alt]
    changed = deepcopy(good)
    changed["spec"]["proxyGroups"][-1]["members"] = [
        dict(miss, include=[prefix + "new"])
    ]
    denied(changed, policyChange=True)
    assert checked(good)["body"]["spec"] == good["spec"]
    assert not req(url(p, "diff"), {})["resolution"]["structureValid"]
    print(
        "PASS partial inventory: unrelated vacant filter allowed for policy change only, affected empty or REJECT-first parents blocked"
    )


if __name__ == "__main__":
    direct_edit()
    draft_race()
    repeated_predicate()
    reactivate()
    materialize()
    partial()
