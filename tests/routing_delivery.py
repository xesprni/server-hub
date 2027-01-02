"""Checks for the disposable native-source lab. No external client requests."""

import re
from concurrent.futures import ThreadPoolExecutor
from urllib.error import HTTPError
from urllib.request import ProxyHandler, build_opener


def check_rights(req, pending):
    plans = req("/routing/plans")
    assert len(plans) == 3
    for plan, fmt in zip(plans, ["yaml", "conf", "module"]):
        health = plan["health"]
        assert (
            plan["enabled"]
            and plan["revision"] == 1
            and not health.get("restrictedInputs")
        )
        assert health["state"] == ("pending" if pending else "ready")
        assert health["formats"] == ([] if pending else [fmt])
    print("PASS ordinary plans", "pending" if pending else "ready", "restricted 0/0/0")


def busy(hub, path):
    assert re.fullmatch("http://127[.]0[.]0[.]1:[0-9]+", hub) and path.startswith(
        "/routing/providers/"
    )

    def read(_):
        try:
            with build_opener(ProxyHandler({})).open(hub + path, timeout=10) as r:
                assert len(r.read()) > 100
                return r.status
        except HTTPError as err:
            assert err.code == 503 and err.headers["Retry-After"] == "1"
            assert not err.read()
            return err.code

    with ThreadPoolExecutor(12) as pool:
        result = list(pool.map(read, range(12)))
    assert set(result) == {200, 503}
    print(
        "PASS provider busy HTTP 200",
        result.count(200),
        "HTTP 503 Retry-After",
        result.count(503),
        "no false 404",
    )


def trace_check(trace, sources):
    trace.seek(0)
    lines = trace.read().decode().splitlines()
    calls = [
        s.removeprefix("routing GET ") for s in lines if s.startswith("routing GET ")
    ]
    wanted = set()
    for s in sources:
        o = s["origin"]
        repo = o["repo"]
        if o["adapter"] == "routeviews":
            wanted.add(repo + "/" + o["path"])
        else:
            prefix = "api.github.com/repos/" + repo + "/"
            wanted.add(prefix + "commits?per_page=1&sha=" + o["reference"])
            if o["adapter"] == "v2fly":
                wanted.add("codeload.github.com/" + repo + "/tar.gz/" + o["reference"])
                tree = [x for x in calls if x.startswith(prefix + "git/trees/")]
                assert len(tree) == 2 and sum("?recursive=1" in x for x in tree) == 1
                wanted.update(tree)
            else:
                wanted.add(prefix + "contents/" + o["path"] + "?ref=" + o["reference"])
                blobs = [x for x in calls if x.startswith(prefix + "git/blobs/")]
                assert len(blobs) <= 1
                wanted.update(blobs)
    assert wanted == set(calls) and len(calls) == len(wanted)
    print(
        "PASS direct-only HTTPS trace",
        len(calls),
        "requests",
        sum(p.startswith("api.routeviews.org/") for p in calls),
        "BGP",
    )
    return lines
