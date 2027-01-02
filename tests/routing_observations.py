"""Two actual lab processes, no external connections or real credentials."""

import json
import os
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import re
import secrets
import tempfile
import time
from urllib.error import HTTPError
from urllib.request import Request

from portal_ci import database, http
from routing_lab import listener


def run(directory, binary):
    from portal_db import sql

    # Refuse to inject a synthetic key into any binary without the debug
    # transport. It constructs the real request, never opens a socket.
    if not __debug__ or b"ROUTING_LAB_OBSERVATIONS" not in binary.read_bytes():
        raise RuntimeError(
            "a debug build with the lab observation transport is required"
        )
    secret = "test." + secrets.token_hex(16)

    def fixture(n, **kwargs):
        (directory / str(n)).write_text(json.dumps({"body": ["8.8.8.0/24"], **kwargs}))

    def req(base, id=None, status=200):
        url = base + "/routing/sources" + (f"/{id}/sync" if id else "")
        r = Request(
            url,
            b"{}" if id else None,
            headers={
                "Authorization": "Bearer " + os.environ["BOOTSTRAP_KEY"],
                "Content-Type": "application/json",
            },
        )
        try:
            result = http.open(r, timeout=8)
        except HTTPError as exc:
            result = exc
        body = result.read()
        assert secret.encode() not in body and result.status == status, (
            result.status,
            status,
        )
        return json.loads(body)

    def events():
        raw = trace_path.read_text()
        assert secret not in raw and "routing GET" not in raw
        return re.findall(r"routing fixture (\d+) (\S+) (true|false)", raw)

    def wait(fn, timeout=10):
        end = time.monotonic() + timeout
        while time.monotonic() < end:
            if result := fn():
                return result
            time.sleep(0.06)
        raise AssertionError("lab did not settle")

    def rows(base):
        return {s["id"]: s for s in req(base)["items"]}

    def done(base, ids):
        entries = rows(base)
        if all(entries[n]["state"] != "syncing" for n in ids):
            return entries

    def wave(a, b, key):
        start = len(events())
        with ThreadPoolExecutor(4) as pool:
            replies = list(pool.map(lambda n: req(a if n % 2 else b, n), range(4, 8)))
        assert all(s["started"] for s in replies)
        observed = wait(lambda: done(a, [4, 5, 6, 7]))
        assert all(observed[i]["state"] == "ready" for i in range(4, 8))
        calls = events()[start:]
        assert len(calls) == 4
        prefix = "/asn/" if key else "/guest/asn/"
        assert all(
            path.startswith(prefix) and active == str(key).lower()
            for _, path, active in calls
        )
        elapsed = [int(y[0]) - int(x[0]) for x, y in zip(calls, calls[1:])]
        assert min(elapsed) >= (100 if key else 1000)
        print("PASS 2 processes", prefix, "4 jobs, intervals ms", elapsed)

    trace_path = directory / "trace"
    with trace_path.open("ab") as trace:

        def instance(auth=False):
            return listener(
                binary=str(binary),
                trace=trace,
                ROUTEVIEWS_API_KEY=secret if auth else "",
                ROUTING_LAB_OBSERVATIONS=str(directory),
                ROUTING_ALLOWED_REPOS="api.routeviews.org/guest",
            )

        for n in [62041, 62014, 59930, 44907, 211157, 32934]:
            fixture(n)
        with instance() as (a, _), instance() as (b, _):
            wave(a, b, False)
            fixture(62041, status=429, retry=3)
            req(a, 4)
            failed = wait(lambda: done(a, [4]))[4]
            assert failed["error"] == "rate_limited"
            recorded = len(events())
            peer = rows(b)
            assert not peer[5]["canSync"] and not peer[1]["syncRetryAt"]
            until = failed["retryAt"]
            assert peer[5]["syncRetryAt"] == until and until > time.time() + 1.8
            req(b, 5, 429)
        with instance(True) as (a, _), instance(True) as (b, _):
            req(b, 6, 429)
            assert len(events()) == recorded
            time.sleep(max(0, until - time.time()) + 0.1)
            fixture(62041)
            wave(a, b, True)
            print("PASS shared Retry-After survives restart, GitHub unaffected")
            for code in [401, 307, 403]:
                fixture(211157, status=code)
                recorded = len(events())
                req(a, 8)
                assert wait(lambda: done(a, [8]))[8]["state"] == "failed"
                assert [x[1:] for x in events()[recorded:]] == [("/asn/211157", "true")]
            print("PASS invalid credentials, redirect rejected, no fallback")
            fixture(211157, delay=22000)
            req(b, 8)
            wait(lambda: len(events()) == recorded + 2)
            assert (
                sql(
                    "SELECT count(*) FROM pg_stat_activity WHERE usename='hub_app' AND state LIKE 'idle in transaction%'"
                )
                == "0"
            )
        # Terminating the lease holder simulates a replica outage. The other
        # replica must wait for the original lease and then be able to proceed.
        start = time.monotonic()
        with instance() as (c, _):
            req(c, 9)
            assert wait(lambda: done(c, [9]), 45)[9]["state"] == "ready"
            duration = time.monotonic() - start
            assert duration >= 30
            print(
                "PASS expired lease recovery, no long transaction",
                round(duration, 2),
                "s",
            )
            assert events()[-1][1:] == ("/guest/asn/32934", "false")
            for table in (
                "routing_history",
                "routing_sources",
                "routing_versions",
                "routing_files",
                "audit",
            ):
                assert secret not in sql(f"SELECT row_to_json(t) FROM {table} t")
            print("PASS synthetic key absent from responses, logs, audit and material")


if __name__ == "__main__":
    import sys

    with tempfile.TemporaryDirectory() as tmp, database(create=False) as env:
        os.environ.update(env)
        run(
            Path(tmp),
            Path(
                sys.argv[1] if len(sys.argv) > 1 else "target/debug/hub-api"
            ).resolve(),
        )
