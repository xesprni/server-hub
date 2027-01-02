"""Validate controlled, local native snapshots using the lab feature."""

import secrets

from lab import prefix, req
from routing_samples import (
    bind,
    change,
    create,
    lookup,
    member,
    outsider,
    preview,
    rename,
    root,
    sync,
    team,
    write,
)

alpha = create("alpha")
beta = create("beta")
for failure in ["bad", "corrupt", "traversal", "cycle"]:
    create("evil", failure, member, False)
for bad in [
    "http://localhost/r",
    "user/example.git",
    "a/b/../../other",
    "a/b?x",
    "x@y/z",
]:
    req(
        "/routing/sources/validate",
        {
            "group": team,
            "origin": {
                "repo": bad,
                "path": "rules",
                "reference": "main",
                "adapter": "classical",
            },
            "name": "bad",
            "intervalHours": 0,
        },
        member,
        status=400,
    )
outside = req("/routing/sources", key=outsider)["items"]
assert all(row["group"] == "*" and not row["canEdit"] for row in outside)
assert not {alpha["id"], beta["id"]}.intersection(row["id"] for row in outside)
req(f"/routing/sources/{alpha['id']}/impact", {}, outsider, status=403)
req(f"/routing/catalog?source_id={alpha['id']}", key=outsider, status=403)
alpha = rename(alpha)
assert alpha["intervalHours"] == 0 and alpha["enabled"]
print("PASS validated edit, manual-only, bad inputs, scope")


p = {
    "group": team,
    "name": prefix,
    "enabled": True,
    "spec": {
        "mode": "manual",
        "client": "mihomo",
        "terminal": "Final",
        "sources": [bind(alpha, "DIRECT"), bind(beta, "REJECT")],
        "rules": [
            {
                "id": "one",
                "type": "DOMAIN",
                "value": "override.invalid",
                "target": "DIRECT",
                "enabled": True,
            }
        ],
    },
}
r = preview(p)
assert r["unresolved"] == 1 and not r["valid"] and r["duplicates"] == 1
req("/routing/plans", dict(**p, versions=r["versions"]), member, status=409)
p["spec"]["resolutions"] = r["proof"]
r = preview(p)
assert (
    r["valid"]
    and r["trace"][1]["target"] == "DIRECT"
    and r["trace"][1]["origins"] == [1, 2]
)
plan = req("/routing/plans", {**p, "versions": r["versions"]}, member)


def issue():
    v = {"name": prefix, "kind": "rules", "plan": plan["id"], "format": "classical"}
    return req(
        "/routing/links",
        {
            **v,
            "confirmed": True,
            "versions": r["versions"],
            "planRevision": plan["revision"],
        },
        member,
    )["link"]


link = issue()


def get(url):
    return req(url, key=None, raw=True)


first = get(link)
assert (
    first.index(b"override.invalid")
    < first.index(b"alpha.invalid")
    < first.index(b"beta.invalid")
)
print(
    "PASS two native list fixtures, conflict blocked then resolved, origins and first match"
)
p["spec"]["sources"].reverse()
r = preview(p)
assert not r["valid"]
p["spec"]["resolutions"] = r["proof"]
r = preview(p)
assert r["valid"] and r["trace"][1]["target"] == "REJECT"
plan = req(
    f"/routing/plans/{plan['id']}",
    {**p, "versions": r["versions"], "revision": plan["revision"]},
    member,
    "PATCH",
)
second = get(link)
assert second.index(b"beta.invalid") < second.index(b"alpha.invalid")
print("PASS reordered existing link, decision updated")
impact = req(f"/routing/sources/{alpha['id']}/impact", {}, member)
assert len(impact["plans"]) == 1 and len(impact["links"]) == 1
change(alpha, {"repo": alpha["origin"]["repo"]}, "/delete", 409)
change(alpha, {"enabled": False})
req(link, key=None, status=404)
change(lookup(alpha), {"enabled": True})
alpha = lookup(alpha)
assert get(link) == second
change(alpha, {"enabled": False}, expected=409, proof=impact["proof"])
print("PASS references block deletion, disabled source revoked, stale proof refused")
prior = alpha["version"]
write("alpha", "next")
alpha = sync(alpha)
assert alpha["version"] != prior and lookup(beta)["version"] == beta["version"]
diff = req(
    f"/routing/sources/{alpha['id']}/diff?version={alpha['version']}&prior={prior}",
    key=member,
)
assert diff == {
    "added": ["fresh.list"],
    "removed": ["removed.list"],
    "modified": ["same.list"],
    "renamed": [dict(**{"from": "old.list", "to": "moved.list"})],
}
assert b"new.invalid" in get(link)
write("alpha", "corrupt")
previous = alpha["version"]
alpha = sync(alpha)
assert (
    alpha["state"] == "failed"
    and alpha["version"] == previous
    and b"new.invalid" in get(link)
)
(root / "alpha" / "archive.gz").rename(
    root / "alpha" / ("offline-" + secrets.token_hex(4))
)
alpha = sync(alpha)
assert alpha["state"] == "failed" and get(link).count(b"new.invalid") == 1
change(alpha, {"version": prior}, "/rollback")
assert get(link) == second and lookup(beta)["version"] == beta["version"]
print(
    "PASS add, edit, remove, rename, corruption, offline last good, isolated rollback, saved override"
)
unused = create("evil")
change(unused, {"repo": unused["origin"]["repo"]}, "/delete")
req(f"/routing/sources/{unused['id']}/impact", {}, member, status=404)
print("PASS unreferenced source removed")
