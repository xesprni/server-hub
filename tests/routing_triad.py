"""Prove ordered composition, explicit choices and child revocation with three lab sources."""

import hashlib
import json
import re

from lab import hub, prefix, req
from routing_samples import (
    bind,
    change,
    create,
    lookup,
    member,
    preview,
    sync,
    team,
    write,
)

sources = [create(name) for name in ("one", "two", "three")]
one, two, three = sources
node = req(
    "/nodes",
    {"name": prefix + "HK", "grp": team, "port": 34990, "address": "127.0.0.1"},
)
sub = req("/subscriptions", {"name": prefix, "nodes": [node["id"]]})


def get(url, status=200):
    return req(url, key=None, raw=True, status=status).decode()


legacy = get(sub["link"])


def version(client, order):
    selected = []
    for i in order:
        binding = bind(sources[i], "REJECT" if i == 2 else "DIRECT")
        binding["items"].append(
            {"path": "shared.list", "target": "AI", "enabled": True}
        )
        selected.append(binding)
    return {
        "name": prefix + client,
        "group": team,
        "enabled": True,
        "spec": {
            "mode": "hybrid",
            "terminal": "Final",
            "client": client,
            "sources": selected,
            "rules": [
                {
                    "id": "own",
                    "type": "DOMAIN",
                    "value": "own.invalid",
                    "target": "DIRECT",
                    "enabled": True,
                }
            ],
            "additions": [
                {
                    "id": "add",
                    "type": "DOMAIN",
                    "value": "plus.invalid",
                    "target": "AI",
                    "enabled": True,
                }
            ],
        },
    }


def order(report):
    return [p["source"] for p in report["parts"][2::2]]


def decide(p, source):
    report = preview(p)
    assert report["unresolved"] == 1 and report["duplicates"] == 4
    conflict = report["conflicts"][0]
    assert [report["parts"][i]["source"] for i in conflict["origins"]] == order(report)
    choice = next(
        i for i in conflict["origins"] if report["parts"][i]["source"] == source["id"]
    )
    p["spec"]["decisions"] = {conflict["condition"]: report["parts"][choice]["choice"]}
    return preview(p)


def chosen(r):
    trace = next(
        row for row in r["trace"] if row["condition"] == "DOMAIN-SUFFIX,example.org"
    )
    return r["parts"][trace["winner"]]["source"]


def save(p, r):
    body = {**p, "versions": r["versions"]}
    if "id" in p:
        return req("/routing/plans/" + str(p["id"]), body, member, "PATCH")
    return req("/routing/plans", body, member)


def issue(p, kind, fmt):
    payload = {"plan": p["id"], "kind": kind, "format": fmt, "name": p["name"] + fmt}
    if kind == "merged":
        payload["subscription"] = sub["id"]
    r = req("/routing/preview", payload, member)
    assert r["valid"] and r["revision"] == p["revision"]
    return req(
        "/routing/links",
        {
            **payload,
            "versions": r["versions"],
            "confirmed": True,
            "planRevision": r["revision"],
        },
        member,
    )["link"]


def decode(text, mi):
    return (
        [json.loads(s.strip()[2:]) for s in text.splitlines()[1:]]
        if mi
        else text.strip().splitlines()
    )


def compare(p, r, urls):
    assert r["valid"]
    rules, merged = map(get, urls)
    mi = p["spec"]["client"] == "mihomo"
    rows = decode(rules, mi)
    digest = hashlib.sha256("\n".join(rows).encode()).hexdigest()
    assert digest == r["orderedDigest"]
    assert rows == [x["condition"] for x in r["trace"]]
    paths = {}
    if mi:
        names = re.findall(r"^\s*(source-[-\w]+):\s*$", merged, re.MULTILINE)
        locations = re.findall(
            r"^\s*url: (http://127\.0\.0\.1:\d+/routing/providers/\S+)",
            merged,
            re.MULTILINE,
        )
        assert len(names) == len(locations) and len(set(names)) == len(names) > 1
        paths = dict(zip(names, locations))
        policies = re.findall(r"^\s*- RULE-SET,([^,]+),([^,\s]+)", merged, re.MULTILINE)
        assert "MATCH,Final" in merged
    else:
        assert merged.strip().endswith("FINAL,Final,dns-failed")
        policies = re.findall(r"^RULE-SET,([^,]+),([^,\s]+)", merged, re.MULTILINE)
    rendered = []
    refs = []
    for key, target in policies:
        url = paths[key] if mi else key
        assert url.startswith(hub + "/routing/providers/")
        child = url[len(hub) :]
        refs.append(child)
        rendered.extend((line, target) for line in decode(get(child), mi))
    assert [line for line, _ in rendered] == rows
    for (_, target), item in zip(rendered, r["trace"]):
        scope = r["parts"][item["winner"]]["source"]
        expected = item["target"]
        if expected == "AI" and scope > 0:
            expected = f"S{scope}-AI"
        assert expected == target
    print(
        "PASS",
        p["spec"]["client"],
        "order",
        order(r),
        "winner",
        chosen(r),
        "input",
        r["original"],
        "duplicates",
        r["duplicates"],
        "effective",
        len(rows),
        "segments",
        len(refs),
        "ordered SHA256",
        digest,
    )
    return refs


for client, formats in [
    ("mihomo", ("classical", "yaml")),
    ("shadowrocket", ("list", "conf")),
]:
    p = version(client, [0, 1, 2])
    r = decide(p, two)
    assert chosen(r) == two["id"]
    p = save(p, r)
    urls = issue(p, "rules", formats[0]), issue(p, "merged", formats[1])
    old = compare(p, r, urls)
    entries = p["spec"]["sources"]
    entries.insert(1, entries.pop(2))
    assert chosen(preview(p)) == two["id"]
    entries.insert(0, entries.pop(1))
    r = preview(p)
    assert chosen(r) == two["id"] and order(r) == [three["id"], one["id"], two["id"]]
    previous = p["spec"]["decisions"]
    p["spec"]["decisions"] = {}
    open_review = preview(p)
    assert not open_review["valid"] and chosen(open_review) == three["id"]
    req(
        "/routing/plans/" + str(p["id"]),
        {**p, "versions": r["versions"]},
        member,
        "PATCH",
        409,
    )
    p["spec"]["decisions"] = previous
    p = save(p, r)
    for path in old:
        get(path, 404)
    refs = compare(p, r, urls)
    removed = p["spec"]["sources"].pop()
    assert not preview(p)["valid"]
    p["spec"]["sources"].append(removed)
    assert preview(p)["valid"]
    p["spec"]["sources"][2]["id"] = one["id"]
    assert not preview(p)["valid"]
    p["spec"]["sources"][2]["id"] = two["id"]
    previous = lookup(three)
    write("three", "next")
    current = sync(three)
    assert current["version"] != previous["version"]
    req(
        "/routing/plans/" + str(p["id"]),
        {**p, "versions": r["versions"]},
        member,
        "PATCH",
        409,
    )
    stale = {
        "plan": p["id"],
        "kind": "rules",
        "format": formats[0],
        "name": "stale",
        "confirmed": True,
        "planRevision": p["revision"],
        "versions": r["versions"],
    }
    req("/routing/links", stale, member, status=409)
    updated = preview(p)
    assert chosen(updated) == two["id"]
    compare(p, updated, urls)
    change(current, {"version": previous["version"]}, "/rollback")
    compare(p, preview(p), urls)
    change(lookup(three), {"enabled": False})
    for path in [*urls, *refs]:
        get(path, 404)
    assert get(sub["link"]) == legacy
    change(lookup(three), {"enabled": True})
    compare(p, preview(p), urls)
    print(
        "PASS",
        client,
        "move twice, remove, restore, update, stale draft and issuance blocked, rollback, disabled links and providers, unaffected legacy",
    )
