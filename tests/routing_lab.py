"""Loopback signed delivery with real browser and database fixtures."""

import os
import secrets
import subprocess
import sys
import time
from contextlib import contextmanager

from bootstrap_ci import service
from portal_ci import database, http, loopback


@contextmanager
def listener(trace=None, *, binary=None, **options):
    app, config = service(False, True)
    address = loopback()
    hub = "http://" + address
    site = "http://" + loopback()
    assert hub != site and __debug__
    config.update(
        BIND=address,
        CONSOLE_ORIGIN=site,
        ROUTING_PUBLIC_ORIGIN=hub,
        ROUTING_SIGNING_KEY=secrets.token_hex(32),
    )
    if trace is not None:
        config["ROUTING_TRACE"] = "1"
    config.update(options)
    with subprocess.Popen(
        [binary or "target/debug/" + app],
        env=config,
        stdout=subprocess.DEVNULL,
        stderr=trace,
    ) as proc:
        try:
            for _ in range(120):
                if proc.poll() is not None:
                    raise RuntimeError("Hub startup failed")
                try:
                    if http.open(hub + "/ready", timeout=1).status == 200:
                        break
                except OSError:
                    time.sleep(0.15)
            else:
                raise RuntimeError("Hub not ready")
            os.environ.update(TEST_HUB=hub, CONSOLE_ORIGIN=site)
            yield hub, site
        finally:
            proc.terminate()
            proc.wait(timeout=8)


def authorized(env, req, role):
    ids = [
        req(
            "/nodes",
            {
                "name": "Browser-" + x,
                "address": "127.0.0.1",
                "port": 32289,
                "grp": "default",
            },
        )["id"]
        for x in ["HK01", "JP01", "TW01", "US01", "SG01", "KR01", "DE01"]
    ]
    sid = req("/subscriptions", {"name": "Browser", "nodes": ids})["id"]
    for p in req("/routing/plans")[:2]:
        p["spec"]["groupSubscription"] = sid
        r = req("/routing/preview", dict(p, kind="plan"))
        assert r["valid"]
        saved = req(
            f"/routing/plans/{p['id']}",
            dict(p, versions=r["versions"], groupProof=r["groupProof"]),
            method="PATCH",
        )
        fmt = "yaml" if p["spec"]["client"] == "mihomo" else "conf"
        body = {
            "plan": p["id"],
            "name": "sample-" + fmt,
            "kind": "merged",
            "subscription": sid,
            "format": fmt,
        }
        report = req("/routing/preview", body)
        assert report["valid"]
        req(
            "/routing/links",
            dict(
                body,
                confirmed=True,
                versions=report["versions"],
                groupProof=report["groupProof"],
                review=report["deliveryProof"],
                planRevision=saved["revision"],
            ),
        )
    other = req(
        "/nodes",
        {"name": "Other", "grp": "example", "address": "127.0.0.1", "port": 34450},
    )["id"]
    foreign = req("/subscriptions", {"name": "Foreign", "nodes": [other]})["id"]
    req(
        "/roles",
        {
            "name": "hidden",
            "permissions": ["routing", "subscriptions"],
            "groups": ["default"],
            "menus": ["routing"],
        },
    )
    env.update(
        TEST_ROUTING_WRITER=role("writer", ["routing", "subscriptions"], ["default"]),
        TEST_ROUTING_REVIEWER=role(
            "reviewer", ["routing-read", "subscriptions"], ["default"]
        ),
        TEST_EMPTY_WRITER=role("empty", ["routing"], ["unused"]),
        TEST_HIDDEN_WRITER=req("/grants", {"name": "hidden", "role": "hidden"})["key"],
        TEST_FOREIGN_SUBSCRIPTION=str(foreign),
    )


def browser_cases(hub, site, cold=False, revision=None, native=None):
    from lab import req, role

    env = {**os.environ, "VITE_HUB": hub}
    from routing_edges import console_edge

    with console_edge(hub, site, customer=bool(native)):
        if native:
            subprocess.run(
                ["node", "tests/browser-routing-native.mjs"],
                env={**env, "TEST_NATIVE_SUB": str(native)},
                check=True,
            )
            return
        if revision:
            fast, trigger = revision
            subprocess.run(
                ["node", "tests/browser-routing-revision.mjs"],
                env={
                    **env,
                    "FAST_SOURCE": str(fast["id"]),
                    "RATE_SOURCE": str(trigger["id"]),
                },
                check=True,
            )
            return
        for name in ["-defaults", "", "-access"]:
            if cold and not name:
                break
            if not name:
                authorized(env, req, role)
            subprocess.run(
                ["node", "tests/browser-routing" + name + ".mjs"],
                env=env,
                check=True,
            )


if __name__ == "__main__":
    with database(create=False) as env:
        os.environ.update(env)
        live = os.getenv("ROUTING_RUN_LIVE") == "1"
        with listener() as (hub, site):
            if live:
                from lab import req
                from routing_upstream import sync

                sync(req)
            browser_cases(hub, site, cold=not live)
            if not live:
                sys.exit(0)
            subprocess.run(
                ["python3", "tests/routing_groups.py"],
                env={**os.environ, "TEST_SERVICE": "telegram"},
                check=True,
            )
