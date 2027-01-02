"""On a new isolated lab database only. Exercise two principals and signed children."""

import os
import time
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit

import yaml
from isolated import local_pg


def issued(req, plan, sub, key, name):
    payload = {
        "plan": plan["id"],
        "name": name,
        "kind": "merged",
        "format": "yaml",
        "subscription": sub,
    }
    report = req("/routing/preview", payload, key)
    assert report["valid"]
    response = req(
        "/routing/links",
        dict(
            payload,
            confirmed=True,
            planRevision=plan["revision"],
            versions=report["versions"],
            groupProof=report["groupProof"],
            review=report["deliveryProof"],
        ),
        key,
    )
    return response["link"]


def measured(sql, req, paths, tag):
    def count():
        # Include control commands so the same interval can be compared to
        # both the server business counter and the complete PG statement count.
        return tuple(
            map(
                int,
                sql("""WITH q AS (
            SELECT calls,upper(split_part(ltrim(query),' ',1)) AS verb,query
            FROM pg_stat_statements WHERE toplevel
            AND userid='hub_app'::regrole AND dbid=(SELECT oid FROM pg_database WHERE datname=current_database())
        ) SELECT coalesce(sum(calls),0),
            coalesce(sum(calls) FILTER (WHERE verb='SELECT'),0),
            coalesce(sum(calls) FILTER (WHERE verb='BEGIN'),0),
            coalesce(sum(calls) FILTER (WHERE verb='COMMIT'),0),
            coalesce(sum(calls) FILTER (WHERE verb IN ('ROLLBACK','SET','SAVEPOINT','RELEASE','DEALLOCATE','DISCARD')),0),
            coalesce(sum(calls) FILTER (WHERE query ILIKE '%routing_files%'),0),
            coalesce(sum(calls) FILTER (WHERE query ILIKE '%routing_files%' AND query ILIKE '%payload%'),0)
          FROM q""").split("|"),
            )
        )

    before = count()
    start = time.monotonic()
    with ThreadPoolExecutor(min(len(paths), 50)) as workers:
        replies = list(workers.map(lambda p: req(p, key=None, raw=True), paths))
    duration = round(time.monotonic() - start, 3)
    total, selects, begins, commits, control, files, reads = [
        a - b for a, b in zip(count(), before)
    ]
    statements = total - begins - commits - control
    assert statements >= selects and files >= reads
    if tag.endswith("hot"):
        assert files == 0 and selects >= len(paths) * 6
    print(
        "PASS",
        tag,
        "HTTP 200",
        len(paths),
        "SQL total",
        total,
        "business",
        statements,
        "SELECT",
        selects,
        "BEGIN",
        begins,
        "COMMIT",
        commits,
        "other control",
        control,
        "other business",
        statements - selects,
        "routing_files",
        files,
        "payload reads",
        reads,
        "seconds",
        duration,
        flush=True,
    )
    return replies, statements, reads


def exercise(sql, lab):
    local_pg()
    assert __debug__ and os.environ["LAB_DB"].startswith("hub-lab-layer-p1-")
    req = lab.req
    sql("CREATE EXTENSION IF NOT EXISTS pg_stat_statements")
    original = req("/routing/plans")[0]
    nodes = [
        req(
            "/nodes",
            {
                "name": "Cold" + name,
                "address": "127.0.0.1",
                "port": 30898,
                "grp": "default",
            },
        )["id"]
        for name in ["HK01", "SG01", "TW01", "US01", "JP01", "KR01", "DE01"]
    ]
    sub = req("/subscriptions", {"name": "Burst", "nodes": nodes})["id"]
    p = original
    assert p["health"]["selectSubscription"] and p["health"]["state"] == "ready"
    member = lab.role("Burst", ["routing", "subscriptions"], ["default"])
    links = [
        issued(req, p, sub, k, n) for k, n in [(lab.admin, "Owner"), (member, "Reader")]
    ]

    def urls(link):
        body = yaml.safe_load(req(link, key=None, raw=True))
        assert len(body["rule-providers"]) == 79
        return {
            a: urlsplit(row["url"]).path for a, row in body["rule-providers"].items()
        }

    first, other = map(urls, links)
    a, b = first["site-cn"], other["site-cn"]
    assert a != b
    cross = a.rsplit("/", 1)[0] + "/" + b.rsplit("/", 1)[1]
    req(cross, key=None, status=404, raw=True)
    replies, _, reads = measured(sql, req, [a, b] * 8, "cross-owner cold")
    assert len(set(replies)) == 1 and reads == 1
    paths = [p for alias in first for p in (first[alias], other[alias])]
    cold, _, reads = measured(sql, req, paths, "remaining cold")
    assert cold[::2] == cold[1::2] and 0 < reads <= 78
    hot, calls, reads = measured(sql, req, paths, "two owners hot")
    assert cold == hot and not reads and calls <= len(paths) * 8 + 8
    again, calls, reads = measured(sql, req, list(first.values()), "one owner hot")
    assert again == hot[::2] and not reads and calls <= 79 * 8 + 8
    assert b"Copyright (c) 2018-2019 V2Ray" in req(
        first["site-apple"], key=None, raw=True
    )
    req(
        "/roles",
        {
            "name": lab.prefix + "Burst",
            "permissions": ["subscriptions"],
            "groups": ["default"],
        },
    )
    req(b, key=None, status=404, raw=True)
    req(a, key=None, raw=True)
    req(cross, key=None, status=404, raw=True)
    req("/subscriptions/" + str(sub), {"enabled": False}, method="PATCH")
    req(a, key=None, status=404, raw=True)
    req("/subscriptions/" + str(sub), {"enabled": True}, method="PATCH")
    req(a, key=None, raw=True)
    print("PASS signature binding, owner revocation, subscription revocation")
