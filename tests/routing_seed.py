"""Run from the workspace root with debug Hub and Portal binaries and PostgreSQL 18.

Only the cluster created here is modified. No network sync is needed.
"""

import json
import os
import secrets
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from bootstrap_ci import idle, service, simultaneous
from bootstrap_fixture import histories
from bootstrap_matrix import matrix
from portal_ci import database, loopback, server

assert __debug__
DATA = Path("shared/src/routing")
TABLES = "routing_sources,routing_versions,routing_files,routing_history,routing_plans,routing_links"
LEDGER = "SELECT decision FROM hub_bootstrap.routing_seed"


def repeat(sql):
    def migrate(i):
        app, config = service(i % 2 == 1, True)
        subprocess.run(
            ["target/debug/" + app, "migrate"], env=config, check=True, timeout=40
        )

    with ThreadPoolExecutor(6) as pool:
        list(pool.map(migrate, range(6)))
    simultaneous(sql, 2)
    idle(sql)


def fingerprints(sql):
    return sql(
        ";".join(
            f"SELECT count(*),md5(string_agg(md5(row_to_json(t)::text),'' ORDER BY md5(row_to_json(t)::text))) FROM {t} t"
            for t in TABLES.split(",")
        )
    ).splitlines()


def original(req, plans):
    sources = req("/routing/sources")["items"]
    registry = json.loads((DATA / "origins.json").read_text())
    for network, numbers in json.loads((DATA / "networks.json").read_text()):
        for n in numbers:
            registry.append(
                [
                    f"RouteViews · {network} · AS{n}",
                    "api.routeviews.org/guest",
                    "live",
                    f"asn/{n}",
                    "routeviews",
                    "CC-BY-4.0",
                    "open",
                ]
            )
    assert len(registry) == len(sources) == 20
    assert {r[1] for r in registry} == {
        "v2fly/domain-list-community",
        "felixonmars/dnsmasq-china-list",
        "gaoyifan/china-operator-ip",
        "api.routeviews.org/guest",
    }
    assert "proxy-routing" not in json.dumps([plans, sources]).lower()
    assert all(s["origin"]["adapter"] != "publication" for s in sources)
    for entry, row in zip(registry, sources):
        name, repo, reference, path, adapter, license_name, policy = entry
        if adapter == "routeviews":
            assert reference == "live" and path.startswith("asn/")
        else:
            assert len(reference) == 40 and int(reference, 16)
        assert row["origin"] == {
            "repo": repo,
            "reference": reference,
            "path": path,
            "adapter": adapter,
            **({"compose": True} if adapter in ("meta", "v2fly") else {}),
        }
        assert row["name"] == name and row["summary"]["license"] == license_name
        assert (
            policy == "open"
            and row["enabled"]
            and row["canSync"]
            and row["canEdit"]
            and row["canEnable"]
        )
        assert not row["intervalHours"] and not row["summary"]["canDeliver"]
        assert row["summary"]["referenceOnly"] and row["state"] == "registered"
    assert [x["summary"]["counts"]["includes"] for x in sources[:2]] == [0, 0]
    assert [len(p["spec"].get("proxyGroups", [])) for p in plans] == [19, 24, 0]
    assert [p["enabled"] for p in plans] == [True, True, True]
    from urllib.parse import urlencode

    for row, count in zip(sources, [71] + [1] * 19):
        paths = []
        after = ""
        while True:
            query = urlencode(
                {"source_id": row["id"], "version": row["version"], "after": after}
            )
            response = req("/routing/catalog?" + query)
            assert response["total"] == count
            paths.extend(x["path"] for x in response["items"])
            after = response["next"]
            if not after:
                break
        assert len(paths) == len(set(paths)) == count
    for p in plans:
        spec = p["spec"]
        d = spec.get("distribution")
        if d:
            assert len(d["aliases"]) + len(d["extra"]) == (
                79 if spec["client"] == "mihomo" else 47
            )
            assert all(
                x["sourceId"] == sources[0]["id"] and x["path"].startswith("local/")
                for x in d["extra"].values()
            )
            assert [x["id"] for x in spec["sources"]] == [s["id"] for s in sources]
            assert all(
                name in d["aliases"]
                for name in ["cn", "microsoft", "geolocation-!cn", "china46.txt"]
            )
            assert d["combine"]["site-cn"] == [
                {"sourceId": sources[1]["id"], "path": "accelerated-domains.china.conf"}
            ]
            assert "IP-ASN" not in json.dumps(spec)
            assert (
                "local/sites/steam@cn" in d["aliases"]
                and "local/networks/special-use" in d["aliases"]
            )
        r = req("/routing/preview", {"kind": "plan", "plan": p["id"]})
        assert not r["valid"] and r["canSave"] and "preview" not in r
        assert r["health"]["pendingSources"] and not r["health"]["formats"]
        limits = {item["alias"] for item in r["health"].get("restrictedInputs", [])}
        assert not limits
        if p["spec"].get("proxyGroups"):
            assert r["health"]["selectSubscription"] and not r["health"]["formats"]
            assert (
                r["groupResolution"]["structureValid"]
                and not r["groupResolution"]["authorized"]
            )
            assert p["spec"]["terminal"] == "Final"
    print(
        "PASS 20 first-party sources, initial 90 references, no aggregate or delivery before sync"
    )
    return sources


def edits(req):
    plans = req("/routing/plans")
    sources = original(req, plans)
    p = plans[0]
    p["name"] = "Edited"
    spec = p["spec"]
    groups = spec["proxyGroups"]
    region = next(g for g in groups if g["id"] == "HK")
    region["name"] = "Edited Hong Kong"
    region["probe"].update(intervalSeconds=480, timeoutMs=3000)
    groups.remove(next(g for g in groups if g["id"] == "Other"))
    for group in groups:
        group["members"] = [m for m in group["members"] if m.get("groupId") != "Other"]
    groups[1], groups[2] = groups[2], groups[1]
    order = spec["policy"]["order"]
    order[8], order[9] = order[9], order[8]
    # This last AS is used by both plans. Release its explicit edges first.
    for item in plans[:2]:
        x = item["spec"]
        assert (
            x["distribution"]["combine"]["ip-google"].pop()["sourceId"]
            == sources[-1]["id"]
        )
        assert x["sources"].pop()["id"] == sources[-1]["id"]
    other = plans[1]
    review = req("/routing/preview", dict(other, kind="plan"))
    req(
        "/routing/plans/" + str(other["id"]),
        dict(other, versions=review["versions"]),
        method="PATCH",
    )
    r = req("/routing/preview", dict(p, kind="plan"))
    assert not r["valid"] and r["canSave"]
    req(
        "/routing/plans/" + str(p["id"]),
        dict(p, versions=r["versions"]),
        method="PATCH",
    )
    module = plans[2]
    req(
        f"/routing/plans/{module['id']}/delete",
        {"confirmed": True, "revision": module["revision"], "name": module["name"]},
    )

    def change(s, fields, op="", expected=200):
        path = "/routing/sources/" + str(s["id"])
        proof = req(path + "/impact", {})["proof"]
        req(
            path + op,
            dict(fields, confirmed=True, revision=s["revision"], proof=proof),
            method="POST" if op else "PATCH",
            status=expected,
        )

    change(sources[0], {"repo": sources[0]["origin"]["repo"]}, "/delete", 409)
    change(sources[0], {"enabled": False})
    change(sources[-2], {"name": "Edited source"})
    change(sources[-1], {"repo": sources[-1]["origin"]["repo"]}, "/delete")
    result = req("/routing/plans")
    assert (
        len(result) == 2
        and result[0]["name"] == "Edited"
        and result[0]["health"]["state"] == "blocked"
    )
    assert (
        result[0]["spec"]["proxyGroups"] == groups
        and result[0]["spec"]["policy"]["order"] == order
    )
    url = f"/routing/plans/{result[0]['id']}"
    patch = {"enabled": False, "revision": result[0]["revision"]}
    from lab import role

    for key in [
        role("read", ["routing-read"], ["default"]),
        role("foreign", ["routing"], ["elsewhere"]),
    ]:
        req(url, patch, key, method="PATCH", status=403)
    req(url, dict(patch, name="no"), method="PATCH", status=400)
    req(url, dict(patch, enabled=True), method="PATCH", status=400)
    receipt = req(url, patch, method="PATCH")
    assert not receipt["enabled"] and "spec" not in receipt
    req(url, patch, method="PATCH", status=409)
    after = req("/routing/plans")[0]
    assert (
        after["spec"] == result[0]["spec"]
        and not after["enabled"]
        and after["revision"] == patch["revision"] + 1
    )
    print(
        "PASS disable with blocked dependencies, no hidden changes, RBAC and revision"
    )
    sources = req("/routing/sources")["items"]
    assert (
        len(sources) == 19
        and not sources[0]["enabled"]
        and sources[-1]["name"] == "Edited source"
    )


def exercise(sql):
    simultaneous(sql, 6)
    assert sql("SHOW server_version_num").startswith("18")
    assert sql(LEDGER) == "installed"
    before = histories(sql)
    assert [len(v) for v in before.values()] == [21, 32]
    matrix(sql)
    app, config = service(False, True)
    config.update(
        ROUTING_PUBLIC_ORIGIN="http://" + loopback(),
        ROUTING_SIGNING_KEY=secrets.token_hex(32),
    )
    with server(app, **config) as hub:
        os.environ["TEST_HUB"] = hub
        from lab import req

        edits(req)
    saved = fingerprints(sql)
    repeat(sql)
    assert fingerprints(sql) == saved
    print(
        "PASS user rename, probes, order, disables, reference checks, group/plan/source deletions and concurrent migrations"
    )
    sql("TRUNCATE routing_revisions,routing_drafts,subscription_profiles," + TABLES)
    empty = fingerprints(sql)
    repeat(sql)
    assert sql(LEDGER) == "installed" and fingerprints(sql) == empty

    # Model the preceding policy (no ledger) after applying all migrations.
    prior = "DROP TABLE hub_bootstrap.routing_seed; UPDATE hub_bootstrap.state SET policy='previous'"
    for command in [
        "INSERT INTO routing_history(source,at,actor,status,sha,prior,details) VALUES(77,1,'example','failed','','','{}')",
        """INSERT INTO routing_sources(name,grp,actor,spec,revision,draft,deleted,enabled,active,checked,synced,hours,running,started,error)
        VALUES('Custom','example','example','{"repo":"example/repo","adapter":"classical","path":"rules","reference":"main"}',7,false,false,false,'',0,0,0,0,0,'')""",
    ]:
        sql(prior + ";" + command)
        saved = fingerprints(sql)
        repeat(sql)
        assert sql(LEDGER) == "preserved" and fingerprints(sql) == saved
        sql("TRUNCATE routing_revisions,routing_drafts,subscription_profiles," + TABLES)
        repeat(sql)
        assert sql(LEDGER) == "preserved" and fingerprints(sql) == empty
    print(
        "PASS installed and skipped ledgers survive full removal, including a history-only legacy installation"
    )
    sql(
        prior
        + "; ALTER TABLE routing_plans ADD CONSTRAINT deliberate_failure CHECK(false)"
    )
    failed = subprocess.run(
        ["target/debug/" + app, "migrate"],
        env=config,
        capture_output=True,
        timeout=35,
        check=False,
    )
    assert failed.returncode and b"routing plan failed" in failed.stderr
    assert not sql("SELECT to_regclass('hub_bootstrap.routing_seed')")
    assert fingerprints(sql) == empty
    sql("ALTER TABLE routing_plans DROP CONSTRAINT deliberate_failure")
    repeat(sql)
    assert sql(LEDGER) == "installed"
    saved = fingerprints(sql)
    assert [s.split("|")[0] for s in saved] == ["20", "20", "90", "20", "3", "0"]
    assert (
        sql(
            "SELECT count(*) FROM routing_sources WHERE spec->>'adapter'='publication' OR spec->>'repo' ILIKE '%proxy-routing%'"
        )
        == "0"
    )
    repeat(sql)
    assert fingerprints(sql) == saved and histories(sql) == before
    print(
        "PASS injected late failure, atomic rollback and retry, old empty database seeded once, histories unchanged"
    )


if __name__ == "__main__":
    with database(create=False) as env:
        os.environ.update(env)
        from portal_db import sql

        exercise(sql)
