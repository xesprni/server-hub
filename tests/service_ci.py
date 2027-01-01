"""Isolated local Hub with explicitly bound, non-production provider origins."""

import os, secrets, tempfile, subprocess
from contextlib import ExitStack
from pathlib import Path
from portal_ci import database, loopback, base, check, http
from shop_ci import private
import time


def run(test):
    with ExitStack() as stack:
        e = stack.enter_context(database())
        os.environ.update(e)
        from portal_db import setup

        setup()
        temp = Path(stack.enter_context(tempfile.TemporaryDirectory()))
        fixtures = temp / "fixtures"
        fixtures.mkdir()
        e.update(
            TEST_SHOP="disposable",
            TEST_HUB="http://" + loopback(),
            TEST_PORTAL="http://" + loopback(),
            PORTAL_ORIGIN="http://" + loopback(),
            CONSOLE_ORIGIN="http://" + loopback(),
            PORTAL_MAILBOX=str(temp),
            ROUTING_LAB_SOURCE=str(fixtures),
        )

        def start(app, url, **opts):
            proc = subprocess.Popen(
                ["target/debug/" + app],
                env={**base, "BIND": url[7:], **opts},
                stdout=subprocess.DEVNULL,
            )
            stack.callback(proc.wait, 10)
            stack.callback(proc.terminate)
            for _ in range(100):
                assert proc.poll() is None
                try:
                    with http.open(url + "/ready", timeout=1) as r:
                        if r.status == 200:
                            return
                except OSError:
                    time.sleep(0.1)
            raise AssertionError("ready")

        start(
            "hub-api",
            e["TEST_HUB"],
            DATABASE_URL=e["DATABASE_URL"],
            CONSOLE_ORIGIN=e["CONSOLE_ORIGIN"],
            COMMERCE_ENABLED="1",
            ROUTING_PUBLIC_ORIGIN=e["TEST_HUB"],
            ROUTING_SIGNING_KEY=secrets.token_hex(32),
            ROUTING_ALLOWED_REPOS="fixture/three",
            ROUTING_LAB_SOURCE=str(fixtures),
            NODE_PUSH="2",
            NODE_PULL="2",
            NODE_SYNC="1",
        )
        start(
            "portal-api",
            e["TEST_PORTAL"],
            DATABASE_URL=e["PORTAL_URL"],
            PORTAL_KEY=e["PORTAL_KEY"],
            PORTAL_ORIGIN=e["PORTAL_ORIGIN"],
            PORTAL_WRITES="1",
            PORTAL_MAILBOX=str(temp),
            SUBSCRIPTION_ORIGIN=e["TEST_HUB"],
        )
        stack.enter_context(
            private("hub-api", "fulfill", DATABASE_URL=e["FULFILL_URL"])
        )
        check(e, test)


if __name__ == "__main__":
    import sys

    run(sys.argv[1] if len(sys.argv) > 1 else "service_center")
