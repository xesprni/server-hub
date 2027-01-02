"""No sensitive values or URLs printed. Isolated preview receipts only."""

import os
import re
import time

from isolated import local_pg
from lab import HTTPError, Request, hub, prefix, req, role, urlopen

local_pg()
sources = req("/routing/sources")["items"]


def source(kind):
    return next(s["id"] for s in sources if s["origin"]["adapter"] == kind)


a, b = source("v2fly"), source("meta")
service = os.environ["TEST_SERVICE"]
related = os.environ["TEST_RELATED"]
g = prefix + "team"
member = role("login", ["routing", "subscriptions"], [g])
session = req("/sessions", {}, member)["session"]
other = role("stranger", ["routing", "subscriptions"], [prefix + "other"])
n = req(
    "/nodes", {"name": prefix + "HK", "grp": g, "address": "127.0.0.1", "port": 34649}
)
sub = req("/subscriptions", {"name": prefix, "nodes": [n["id"]], "quota": 50})
old = sub["link"]
s = "/subscriptions/" + str(sub["id"])


def spec(client, target="AI", mode="hybrid"):
    return {
        "client": client,
        "mode": mode,
        "sources": [
            {
                "id": a,
                "items": [{"path": service, "target": target, "enabled": True}],
            },
            {
                "id": b,
                "items": [
                    {
                        "path": f"geosite/classical/{service}.list",
                        "target": target,
                        "enabled": True,
                    },
                    {
                        "path": f"geosite/classical/{related}.list",
                        "target": target,
                        "enabled": True,
                    },
                ],
            },
        ],
        "terminal": "Final",
    }


def make(x, tag):
    p = {"name": prefix + tag, "group": g, "spec": x, "enabled": True}
    preview = req("/routing/preview", {**p, "kind": "plan"}, session)
    assert (
        preview["valid"]
        and preview["duplicates"] >= 20
        and preview["parts"][0]["source"] == a
    )
    return req("/routing/plans", {**p, "versions": preview["versions"]}, session)


def issue(plan, fmt, merged=False, expires=0):
    payload = {
        "plan": plan["id"],
        "kind": "merged" if merged else "rules",
        "format": fmt,
        "subscription": sub["id"] if merged else None,
        "expires": expires,
        "name": prefix + fmt,
    }
    preview = req("/routing/preview", payload, session)
    assert preview["valid"] and "127.0.0.1" not in preview["preview"]
    body = {
        **payload,
        "planRevision": plan["revision"],
        "versions": preview["versions"],
        "confirmed": True,
    }
    req("/routing/links", body, other, status=403)
    req("/routing/links", {**body, "confirmed": False}, session, status=400)
    response = req("/routing/links", body, session)
    return response["link"], response["id"], body


def download(path, expected=200):
    try:
        r = urlopen(Request(hub + path), timeout=15)
    except HTTPError as err:
        r = err
    assert r.status == expected, (r.status, expected)
    assert "private" in r.headers["Cache-Control"] and (
        "no-store" in r.headers["Cache-Control"] or path.startswith("/subscribe/")
    )
    return r.read().decode()


def refs(text):
    urls = re.findall(
        r"http://127\.0\.0\.1:\d+/routing/providers/\d+/[a-z0-9-]+/[\w-]+", text
    )
    assert urls and all(v.startswith(hub + "/") for v in urls)
    return [v[len(hub) :] for v in urls]


def state(stage, paths, codes):
    for path, code in zip(paths, codes):
        download(path, code)
    print(stage, " ".join(map(str, codes)), flush=True)


p = make(spec("mihomo"), "mi")
ps = make(spec("shadowrocket"), "sr")
pa = make(spec("shadowrocket", "REJECT"), "ad")
print("login and scoped preview PASS")
links = {}
for fmt, plan in [
    ("classical", p),
    ("domain", p),
    ("list", ps),
    ("module", pa),
    ("yaml", p),
    ("conf", ps),
]:
    record = issue(plan, fmt, fmt in ("yaml", "conf"))
    links[fmt] = record
    body = download(record[0])
    if fmt in ("yaml", "conf"):
        urls = refs(body)
        for provider in urls:
            download(provider)
        assert prefix + "HK" in body
        print(fmt, "authorized providers", len(urls))
    else:
        assert (
            prefix not in body
            and "127.0.0.1" not in body
            and "password" not in body
            and all(
                "://" not in line or line.startswith("# ") for line in body.splitlines()
            )
        )
    print(fmt, "PASS", len(body))
rule, rid, rbody = links["classical"]
full, fid, fbody = links["yaml"]
lst, lid, lbody = links["list"]
conf, cid, cbody = links["conf"]
dep = refs(download(full))[0]
srdep = refs(download(conf))[0]
allpaths = [old, rule, full, dep, lst, conf, srdep]
print(
    "matrix legacy | MI rules | MI merged | MI provider | SR rules | SR merged | SR provider"
)
state("initial", allpaths, [200] * 7)
assert not req("/routing/links", key=other)
assert all(
    "link" not in x and "digest" not in x for x in req("/routing/links", key=session)
)
req("/routing/eligible?group=" + g, key=other, status=403)
req(
    "/routing/preview",
    {"plan": p["id"], "kind": "merged", "subscription": sub["id"], "format": "yaml"},
    other,
    status=403,
)
req(
    "/routing/links/" + str(fid),
    {"enabled": False, "confirmed": True, "revision": 1},
    other,
    "PATCH",
    status=403,
)
legacy = download(old)
oldmerged = download(full)
rotated = req(s + "/rotate-link", {})["link"]
state("rotate old", allpaths, [404] + [200] * 6)
assert download(full) == oldmerged and download(rotated) == legacy
allpaths[0] = rotated
req(s + "/rotate-credential", {})
state("rotate node credential", allpaths, [200] * 7)
assert download(full) != oldmerged and download(rotated) != legacy
req(s, {"enabled": False}, method="PATCH")
state("disable subscription", allpaths, [404, 200, 404, 404, 200, 404, 404])
req(s, {"enabled": True}, method="PATCH")
req(
    "/api/server/report",
    {
        "node_id": n["id"],
        "token": n["key"],
        "traffic": {str(sub["id"]): [25, 25]},
        "event": prefix,
    },
    key=None,
)
state("quota", allpaths, [404, 200, 404, 404, 200, 404, 404])
req(s + "/reset", {})
req(s, {"expires": int(time.time()) - 1}, method="PATCH")
state("subscription expiry", allpaths, [404, 200, 404, 404, 200, 404, 404])
req(s, {"expires": 0}, method="PATCH")
req("/roles", {"name": prefix + "login", "permissions": ["routing"], "groups": [g]})
state("lose subscription permission", allpaths, [200, 200, 404, 404, 200, 404, 404])
req(
    "/roles",
    {"name": prefix + "login", "permissions": ["subscriptions"], "groups": [g]},
)
state("lose routing permission", allpaths, [200] + [404] * 6)
req(
    "/roles",
    {
        "name": prefix + "login",
        "permissions": ["subscriptions", "routing"],
        "groups": [prefix + "other"],
    },
)
state("group removed", allpaths, [200] + [404] * 6)
req(
    "/roles",
    {
        "name": prefix + "login",
        "permissions": ["subscriptions", "routing"],
        "groups": [g],
    },
)
state("restore", allpaths, [200] * 7)


def rotate(link_id, body):
    return req(
        "/routing/links/" + str(link_id) + "/rotate", {**body, "revision": 1}, session
    )["link"]


new = rotate(rid, rbody)
state("rotate MI rules", allpaths, [200, 404, 200, 200, 200, 200, 200])
allpaths[1] = new
new = rotate(fid, fbody)
state("rotate MI merged", allpaths, [200, 200, 404, 404, 200, 200, 200])
allpaths[2] = new
allpaths[3] = refs(download(new))[0]
req(
    "/routing/links/" + str(cid),
    {"revision": 1, "enabled": False, "confirmed": True},
    session,
    "PATCH",
)
state("disable SR merged", allpaths, [200, 200, 200, 200, 200, 404, 404])
exp = [
    issue(p, "classical", False, int(time.time()) + 4)[0],
    issue(ps, "conf", True, int(time.time()) + 4)[0],
]
exp.append(refs(download(exp[1]))[0])
state("short-lived active", exp, [200] * 3)
time.sleep(5)
state("short-lived expired", exp, [404] * 3)
req("/grants", {"name": prefix + "login", "role": prefix + "login", "enabled": False})
state("disable actor", allpaths, [200] + [404] * 6)
req("/me", key=session, status=401)
print("PASS owner, role, cross-group, subscriber, dedicated link and credential replay")
