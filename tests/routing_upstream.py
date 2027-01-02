"""Opt in with ROUTING_RUN_LIVE=1 and an offline directory containing
the three reference configs. Never follow a URL inside a reference.
"""

import json
import os
import re
import secrets
import sys
import tempfile
import time
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
from pathlib import Path
from urllib.parse import urlsplit

import yaml
from portal_ci import database
from routing_delivery import busy, check_rights, trace_check
from routing_documents import get
from routing_lab import browser_cases, listener
from routing_priority import ordered_reference, verify_order
from routing_outlets import first_selections, reference_groups
from routing_materials import link, change
from routing_payloads import native, observed, check_payloads, assert_header, BANNED

# Offline config files at 39d161de7ca51d135799323d728e30f157c10193.
PINS = {
    "Proxy-Routing.yaml": "20ac2889aab4f2a2d2e643f6ee110997356c9afa9bec169e53df1d119d8bb77a",
    "Proxy-Routing.conf": "ef2aac0d41bd60925be503484753d5a1b66087295e11f5a53191f77c7bbc3cc0",
    "Ad-Blocking.sgmodule": "09c4c617a649cb5294947f9436f5f7402ee00a1e00a30cb01224e8c36085f47a",
}


def reference(root, name):
    data = (root / name).read_bytes()
    assert sha256(data).hexdigest() == PINS[name]
    return data.decode()


def fetch_all(lab, urls):
    unique = list(dict.fromkeys(urls))
    assert unique and all(u.startswith(lab.hub + "/routing/providers/") for u in unique)
    timings = []
    with ThreadPoolExecutor(len(unique)) as pool:
        for trial in range(2):
            start = time.monotonic()
            responses = list(pool.map(lambda u: get(lab, u), unique))
            timings.append(round(time.monotonic() - start, 3))
            if not trial:
                values = responses
            else:
                assert responses == values
    parts = urlsplit(unique[0]).path.split("/")
    parts[-1] = ("A" if parts[-1][0] != "A" else "B") + parts[-1][1:]
    lab.req("/".join(parts), key=None, status=404, raw=True)
    print(
        "PASS concurrent HTTP 200",
        len(unique),
        "seconds",
        timings,
        "ETag, no-store, tampered 404",
    )
    return dict(zip(unique, values))


def subscription(req, label="Audit"):

    nodes = [
        req(
            "/nodes",
            {
                "name": label + "-" + n,
                "grp": "default",
                "address": "127.0.0.1",
                "port": 32289,
            },
        )["id"]
        for n in ["HK01", "JP01", "TW01", "US01", "SG01", "KR01", "DE01"]
    ]
    return req("/subscriptions", {"name": label, "nodes": nodes})["id"]


def verify(lab, src, sql):
    req = lab.req
    check_rights(req, False)
    rows = native(sql)
    plans = req("/routing/plans")
    sub = subscription(req)

    def issue(i, fmt):
        url = link(req, plans[i], fmt, None if i == 2 else sub)
        data = get(lab, url)
        assert get(lab, url) == data
        assert_header(data)
        assert ("https://www.ripe.net/ris" in data) == (i < 2)
        assert ("University of Oregon" in data) == (i < 2)
        return data

    def counts(i):
        report = req("/routing/preview", {"kind": "plan", "plan": plans[i]["id"]})
        return {item["name"]: item["count"] for item in report["policy"]["sets"]}

    def expand(lines, mi):
        for line in lines:
            if line.startswith("IP-ASN,399358,"):
                for route in observed(rows):
                    route = route if mi else route.replace("IP-CIDR6,", "IP6-CIDR,")
                    yield route + "," + line.split(",", 2)[-1]
            else:
                yield line

    expected = yaml.safe_load(reference(src, "Proxy-Routing.yaml"))
    mi = yaml.safe_load(issue(0, "yaml"))
    assert set(mi) == set(expected) and len(mi["proxies"]) == 7
    expected["rules"] = ordered_reference(list(expand(expected["rules"], True)))
    expected["proxy-groups"] = reference_groups(expected["proxy-groups"])
    verify_order(mi["rules"])
    first_selections(mi)
    for key in expected.keys() - {"rule-providers", "proxies"}:
        assert mi[key] == expected[key], key
    defs = mi["rule-providers"]
    assert len(defs) == 79 and defs.keys() == expected["rule-providers"].keys()
    downloads = fetch_all(lab, [v["url"] for v in defs.values()])
    assert len(downloads) == 79
    first = urlsplit(next(iter(downloads))).path
    payloads = {}
    for alias, value in defs.items():
        original = expected["rule-providers"][alias]
        payloads[alias] = downloads[value.pop("url")]
        original.pop("url")
        assert original == value, alias
    check_payloads(plans[0], rows, payloads, counts(0))

    def section(text, name):
        return text.split("[" + name + "]\n")[1].split("\n\n")[0].strip().splitlines()

    def groups(text):
        for line in section(text, "Proxy Group"):
            name, *parts = line.split(",")
            yield (
                name,
                [x for x in parts if "=" not in x],
                sorted(x for x in parts if "=" in x),
            )

    def urls(line):
        return re.findall(r"https?://[^,)]+", line)

    shadow = reference(src, "Proxy-Routing.conf")
    got = issue(1, "conf")
    assert sorted(section(got, "General")) == sorted(section(shadow, "General"))
    assert list(groups(got)) == list(groups(shadow))
    for i, (actual, original) in enumerate(
        [(got, shadow), (issue(2, "module"), reference(src, "Ad-Blocking.sgmodule"))], 1
    ):
        lines = section(actual, "Rule")
        before = list(expand(section(original, "Rule"), False))
        assert len(lines) == len(before)
        pairs = {}
        for line, wanted in zip(lines, before):
            for url, target in zip(urls(line), urls(wanted), strict=True):
                assert pairs.setdefault(target, url) == url
                line = line.replace(url, target)
            assert line == wanted
        downloads = fetch_all(lab, pairs.values())
        assert len(downloads) == len(pairs) == (47 if i == 1 else 1)
        if i == 1:
            shadow_child = urlsplit(next(iter(downloads))).path
            spec = plans[1]["spec"]
            main = [urls(line)[0] for line in lines if line.startswith("RULE-SET,")]
            aliases = [
                spec["distribution"]["aliases"][k] for k in spec["policy"]["order"]
            ]
            check_payloads(
                plans[1],
                rows,
                {a: downloads[u] for a, u in zip(aliases, main, strict=True)},
                counts(1),
            )
            print(
                "PASS 19/24 ordered groups, nested references, probes, DNS, all ordered rules",
                len(mi["rules"]),
                len(lines),
                "shadow URL occurrences",
                len(urls("\n".join(lines))),
            )
        else:
            module_child = urlsplit(next(iter(downloads))).path
            assert actual.startswith("#!name=") and "#!desc=" in actual
            assert lines[0].count("(DOMAIN,") == 7
            module = next(iter(downloads.values()))
            assert_header(module)
            assert "RIPE NCC" not in module and "RouteViews" not in module
            assert (
                len([s for s in module.splitlines() if s and not s.startswith("#")])
                == 918
            )
    assert all(p["revision"] == 1 for p in req("/routing/plans"))
    assert all(x["state"] == "active" for x in req("/routing/links"))
    print(
        "PASS 3 ordinary unedited plans, module, 7 exceptions and 127 signed resources"
    )

    if os.getenv("ROUTING_KERNELS"):
        from routing_kernel import verify as probe_clients

        probe_clients(lab, plans[0], fetch_all)

    # Changes invalidate cached children and do not affect unrelated links.
    fresh = req("/routing/plans")[0]
    fresh["name"] = "renamed"
    r = req("/routing/preview", dict(fresh, kind="plan"))
    req(
        "/routing/plans/" + str(fresh["id"]),
        dict(fresh, versions=r["versions"], groupProof=r.get("groupProof")),
        method="PATCH",
    )
    req(first, key=None, status=404, raw=True)
    for enabled in [False, True]:
        source = req("/routing/sources")["items"][1]
        change(req, source, {"enabled": enabled})
        req(shadow_child, key=None, status=404, raw=True)
        req(module_child, key=None, raw=True)
    print(
        "PASS edit, combined source revocation, stale signatures after re-enable, independent module"
    )
    return module_child


def sync(req):
    for s in req("/routing/sources")["items"]:
        assert s["state"] == "registered" and s["canSync"]
        assert req(f"/routing/sources/{s['id']}/sync", {})["started"]
    for _ in range(185):
        time.sleep(2)
        if not any(s["state"] == "syncing" for s in req("/routing/sources")["items"]):
            break


def run(src):
    assert __debug__ and os.getenv("ROUTING_RUN_LIVE") == "1"
    for file in PINS:
        reference(src, file)
    with database(create=False) as env, tempfile.TemporaryFile() as trace:
        os.environ.update(env)
        key = secrets.token_hex(32)
        with listener(trace=trace, ROUTING_SIGNING_KEY=key) as (origin, site):
            import lab
            from portal_db import sql
            from routing_seed import original

            sources = original(lab.req, lab.req("/routing/plans"))
            assert not BANNED.search(json.dumps(sources))
            check_rights(lab.req, True)
            if os.getenv("ROUTING_BROWSER") == "1":
                browser_cases(origin, site, native=subscription(lab.req, "Browser"))
            else:
                sync(lab.req)
            synced = lab.req("/routing/sources")["items"]
            assert len(synced) == 20
            for s in synced:
                v = s["summary"]
                assert s["state"] == "ready" and v["canDeliver"] and v["license"]
                assert v["verifiedFiles"] == (
                    1563 if s["origin"]["adapter"] == "v2fly" else 1
                )
                if s["origin"]["adapter"] == "routeviews":
                    assert v["revisionType"] == "sha256" and len(v["commit"]) == 64
                else:
                    assert v["commit"] == s["origin"]["reference"]
            child = verify(lab, src, sql)
        with listener(trace=trace, ROUTING_SIGNING_KEY=key) as (lab.hub, _):
            from routing_bindings import exercise as edits
            from routing_capacity import exercise

            exercise(sql, lab)
            edits(sql, lab)
        trace_check(trace, sources)
        with listener(CREDENTIAL_RPS="1", ROUTING_SIGNING_KEY=key) as (origin, _):
            busy(origin, child)


if __name__ == "__main__":
    run(Path(sys.argv[1]))
