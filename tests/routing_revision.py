"""Regression for a debug Hub with lab transport, PyYAML and a local PG18.
Set ROUTING_BROWSER=1 for the companion Playwright checks. No upstream calls.
"""

import copy
import hashlib
import json
import os
import secrets
import tempfile
import time
from pathlib import Path
from urllib.parse import urlsplit

import yaml
from portal_ci import database
from routing_documents import check_documents, get, manual
from routing_lab import listener
from routing_materials import (
    CN,
    FULL,
    MS,
    PARTIAL,
    PIN,
    catalog,
    change,
    install,
    link,
    settings,
)

# File grants apply to this test's synthetic commit only. A sibling encoding
# of the first entry deliberately has no grant.
SITE_ROOT = "geo/geosite/classical"
SITE_CASES = {
    "cn.yaml": "blackmatrix7",
    "win-spy.list": "2016-2022 CrazyMax",
    "win-update.yml": "2016-2022 CrazyMax",
    "win-extra.yaml": "2016-2022 CrazyMax",
    "google-cn.list": "2013 Felix Yan",
    "apple-cn.yml": "2013 Felix Yan",
    "category-companies.yaml": "blackmatrix7",
    "category-games@cn.yml": "blackmatrix7",
}


def geo_documents(sql, lab, date):
    req = lab.req
    sha = hashlib.sha256(b"synthetic classical subdirectory").hexdigest()
    spec = json.dumps(
        {
            "repo": "MetaCubeX/meta-rules-dat",
            "reference": PIN,
            "adapter": "classical",
            "path": SITE_ROOT,
        }
    )
    paths = json.dumps([*SITE_CASES, "cn.yml", "Win-Spy.yaml", "sub/cn.yaml"])
    # Simulate an additional, already normalized user snapshot. Do not
    # change the original six Meta entries or enable a network adapter.
    sql(f"""BEGIN;
        INSERT INTO routing_versions(sha,tree,created,summary)
        SELECT '{sha}','{PIN}',created,jsonb_set(summary,'{{origin}}','{spec}')
        FROM routing_versions WHERE sha=(SELECT active FROM routing_sources WHERE id=2);
        INSERT INTO routing_files(sha,path,search,payload,digest,client,kind,format,reason,entries,body)
        SELECT '{sha}',file,lower(file),'DOMAIN,sample.invalid',repeat('0',64),
            'mihomo','rules','classical','',1,'DOMAIN,sample.invalid'
        FROM jsonb_array_elements_text('{paths}') AS file;
        INSERT INTO routing_sources(name,grp,actor,spec,revision,draft,deleted,enabled,active,checked,synced,hours,running,started,error)
        VALUES('private-operator-geo','*','fixture','{spec}',1,false,false,true,'{sha}',0,1,0,0,0,'');
        COMMIT;""")
    sid = int(sql("SELECT id FROM routing_sources WHERE name='private-operator-geo'"))
    assert catalog(req, sid, "route") == set(SITE_CASES)
    plan = req("/routing/plans")[0]["spec"]
    plan["sources"].append({"id": sid, "items": []})
    extra = plan["distribution"]["extra"]
    draft = {"group": "default", "name": "Geo notices", "enabled": True, "spec": plan}
    extra["sample"] = {"sourceId": sid, "path": "cn.yml"}
    denied = req("/routing/preview", dict(draft, kind="plan"))
    assert not denied["valid"] and not denied["health"]["formats"]
    assert any(
        entry["alias"] == "sample" for entry in denied["health"]["restrictedInputs"]
    )
    del extra["sample"]
    for i, file in enumerate(SITE_CASES):
        extra[f"sample-{i}"] = {"sourceId": sid, "path": file}
    r = req("/routing/preview", dict(draft, kind="plan"))
    assert r["valid"]
    saved = req(
        "/routing/plans",
        dict(draft, versions=r["versions"], groupProof=r["groupProof"]),
    )
    root = get(lab, link(req, saved, "yaml", plan["groupSubscription"]))
    providers = yaml.safe_load(root)["rule-providers"]
    for name in ["WindowsSpyBlocker-MIT.txt", "DnsmasqChina-WTFPL-2.0.txt"]:
        text = (Path("LICENSES") / name).read_text()
        block = "".join("# " + line + "\n" for line in text.splitlines())
        assert root.count(block) == 1
    for i, (file, credit) in enumerate(SITE_CASES.items()):
        url = providers[f"sample-{i}"]["url"]
        body = get(lab, url)
        assert get(lab, url) == body and yaml.safe_load(body)["payload"] == [
            "DOMAIN,sample.invalid"
        ]
        assert f"# File: {SITE_ROOT}/{file}\n" in body and credit in body
        assert "Modified by Server Hub on " + date in body and "GPL-3.0" in body
        assert ("CrazyMax" in body) == ("CrazyMax" in credit)
        assert ("Felix Yan" in body) == ("Felix Yan" in credit)
    print("PASS file-specific GeoSite grants, signed cold/hot credits, dates and ETags")
    return urlsplit(providers["sample-1"]["url"]).path


def row(req, sid):
    return next(r for r in req("/routing/sources")["items"] if r["id"] == sid)


def cold(sql, lab):
    req = lab.req
    items = req("/routing/sources")["items"]
    assert len(items) == 20 and all(not s["summary"]["canDeliver"] for s in items)
    assert not catalog(req, 1, "route")
    viewer = lab.role("viewer", ["routing-read"], ["default"])
    visible = req("/routing/sources", key=viewer)["items"]
    assert not any(s["canEdit"] or s["canEnable"] or s["canSync"] for s in visible)
    req("/routing/sources/1/impact", {}, key=viewer, status=403)
    req(
        "/routing/sources/1", {"enabled": False}, key=viewer, method="PATCH", status=403
    )
    for s in items:
        if s["enabled"]:
            change(req, s, {"enabled": False})
            disabled = row(req, s["id"])
            assert not disabled["canSync"] and disabled["canEnable"]
            change(req, disabled, {"enabled": True})
        else:
            assert not s["canEnable"]
            change(req, s, {"enabled": True}, 409)
        if s["summary"]["access"] != "open":
            req(f"/routing/sources/{s['id']}/sync", {}, status=409)
    sql("UPDATE routing_sources SET error='rate_limited:1' WHERE id=1")
    s = row(req, 1)
    assert (
        s["error"] == ""
        and s["state"] == "registered"
        and not s["retryAt"]
        and s["canSync"]
    )
    sql("UPDATE routing_sources SET error='' WHERE id=1")
    print("PASS 20 independently enabled entries, read-only scope, no expired errors")


def partial(req, prior_url):
    assert catalog(req, 21, "dns") == {CN}
    assert catalog(req, 21, "route") == {MS}
    assert not catalog(req, 22, "route")
    assert not catalog(req, 3, "dns")
    info = row(req, 21)["summary"]
    assert (
        info["canDeliver"]
        and info["canDeliverDns"]
        and set(info["permittedFiles"]) == {MS, "dns/" + CN}
    )
    assert not info.get("referenceOnly")
    req(prior_url, key=None, raw=True)
    plan = req("/routing/plans")[0]
    preview = req("/routing/preview", dict(plan, kind="plan"))
    assert preview["health"]["state"] == "ready" and not preview["health"].get(
        "restrictedInputs"
    )
    old = copy.deepcopy(plan)
    old["spec"]["sources"].append({"id": 21, "items": []})
    old["spec"]["distribution"]["extra"]["other"] = {"sourceId": 21, "path": CN}
    blocked = req("/routing/preview", dict(old, kind="plan"))
    assert any(
        item["alias"] == "other" for item in blocked["health"]["restrictedInputs"]
    )
    assert not blocked["health"]["formats"]
    # A permitted physical child may be delivered even though other files
    # from the same directory are still barred.
    standalone = manual(req, 21, MS)
    document = req(link(req, standalone, "classical"), key=None, raw=True).decode()
    assert "geo/" + MS in document and CN not in document and "IANA" not in document
    assert yaml.safe_load(document)["payload"]
    print(
        "PASS local/route/DNS separation, absent and empty paths, saved-link permission revocation, blocked extra"
    )


def tombstone(sql, req):
    # Normal deletion rejects live links. Inject a legacy orphan only in this
    # disposable cluster, and confirm it cannot break other links or leak.
    old = req("/routing/links")
    plan = next(p for p in req("/routing/plans") if p["name"] == "fixture-mihomo-22")
    related = [x for x in old if x["plan"] == plan["id"]]
    assert related
    sql(f"""UPDATE routing_plans SET grp='',spec='{{}}' WHERE id={plan["id"]}""")
    remaining = req("/routing/links")
    assert len(remaining) == len(old) - len(related) and all(
        x["plan"] != plan["id"] for x in remaining
    )
    assert not any(
        x["id"] == plan["id"] for x in req("/routing/sources/22/impact", {})["plans"]
    )
    print("PASS malformed legacy tombstone excluded without breaking unrelated links")


def interaction(sql, req):
    from routing_samples import create, lookup, poll, root

    from routing_empty import check_activation

    check_activation(req)
    fast = create("fast")
    trigger = create("slow")
    url = f"/routing/sources/{fast['id']}"
    before = fast["revision"]
    req(url + "/sync", {})
    current = poll(lambda: lookup(fast))
    impacted = req(url + "/impact", {"revision": before})
    assert impacted["revision"] == before + 1 == current["revision"]
    update = {
        "confirmed": True,
        "proof": impacted["proof"],
        "revision": impacted["revision"],
        "name": "after-sync",
    }
    req(url, dict(update, revision=before), method="PATCH", status=409)
    req(url, update, method="PATCH")
    req(url + "/impact", {"revision": before + 1}, status=409)
    current = lookup(fast)
    proof = req(url + "/impact", {"revision": current["revision"]})
    change(req, current, {"name": "other-editor"})
    req(
        url,
        dict(update, revision=proof["revision"], proof=proof["proof"]),
        status=409,
        method="PATCH",
    )
    assert lookup(fast)["name"] == "other-editor"
    # A stale impact ticket is not reusable after a successful intervening sync.
    stale = lookup(fast)
    ack = req(url + "/impact", {"revision": stale["revision"]})
    req(url + "/sync", {})
    poll(lambda: lookup(fast))
    req(
        url,
        dict(update, revision=stale["revision"], proof=ack["proof"]),
        status=409,
        method="PATCH",
    )
    print("PASS sync-only refresh and stale writes before and after confirmation")
    (root / "slow" / "commit.json").write_text('{"retryAfter":4}')
    sql("UPDATE routing_sources SET error='unavailable' WHERE id=3")
    req(f"/routing/sources/{trigger['id']}/sync", {})
    failed = poll(lambda: lookup(trigger))
    deadline = failed["retryAt"]
    assert failed["error"] == "rate_limited" and deadline > time.time()
    good = row(req, 1)
    bad = row(req, 3)
    assert (
        good["error"] == "" and good["syncRetryAt"] == deadline and not good["retryAt"]
    )
    assert (
        bad["error"] == "unavailable"
        and bad["syncRetryAt"] == deadline
        and not bad["retryAt"]
    )
    req(url + "/sync", {}, status=429)
    change(req, good, {"enabled": False})
    disabled = row(req, 1)
    assert disabled["canEnable"] and not disabled["canSync"]
    change(req, disabled, {"enabled": True})
    assert not row(req, 1)["canSync"]
    time.sleep(max(0, deadline - time.time()) + 0.15)
    for sid in [1, 3, trigger["id"]]:
        s = row(req, sid)
        assert s["error"] == ("unavailable" if sid == 3 else "")
        assert not s["retryAt"] and not s["syncRetryAt"] and s["canSync"]
    print(
        "PASS active shared cooldown, unrelated failure, enable during cooldown, 429, expiry and recovery"
    )
    return fast, trigger


def run(root):
    os.environ["ROUTING_LAB_SOURCE"] = str(root)
    key = secrets.token_hex(32)
    with database(create=False) as env:
        os.environ.update(env)
        from portal_db import sql

        def options(allowed):
            return dict(
                settings(allowed), ROUTING_LAB_SOURCE=str(root), ROUTING_SIGNING_KEY=key
            )

        with listener(**options([])):
            import lab

            cold(sql, lab)
            date = install(sql, lab.req)
            assert not catalog(lab.req, 21, "route")
            assert not catalog(lab.req, 22, "route")
        grants = [
            f"MetaCubeX/meta-rules-dat@{PIN}/{SITE_ROOT}/{file}"
            for file in [*SITE_CASES, "Win-Spy.yaml", "sub/cn.yaml"]
        ]
        with listener(**options(FULL + grants)) as (lab.hub, _):
            prior = check_documents(lab, date)
            sample = geo_documents(sql, lab, date)
        with listener(**options(PARTIAL)) as (lab.hub, site):
            lab.req(sample, key=None, raw=True, status=404)
            partial(lab.req, prior)
            tombstone(sql, lab.req)
            fast, trigger = interaction(sql, lab.req)
            if os.environ.get("ROUTING_BROWSER") == "1":
                from routing_lab import browser_cases

                (root / "fixture/slow/commit.json").write_text('{"retryAfter":8}')
                browser_cases(lab.hub, site, revision=(fast, trigger))


if __name__ == "__main__":
    with tempfile.TemporaryDirectory() as td:
        root = Path(td) / "fixtures"
        root.mkdir()
        run(root)
