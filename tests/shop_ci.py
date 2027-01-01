"""Local-only payment acceptance. Builds are supplied by the caller."""

from contextlib import contextmanager, ExitStack
from pathlib import Path
from subprocess import Popen, DEVNULL
from urllib.error import HTTPError
import json
import secrets
import tempfile
import time

from portal_ci import database, server, loopback, base, check, http


@contextmanager
def private(binary, mode, **options):
    env = {**base, "BIND": loopback(), **options}
    process = Popen(["target/debug/" + binary, mode], env=env, stdout=DEVNULL)
    try:
        for _ in range(60):
            assert process.poll() is None, mode
            if mode != "hook":
                break
            try:
                http.open("http://" + env["BIND"] + "/ready", timeout=1)
            except HTTPError as error:
                assert error.code == 404
                break
            except OSError:
                time.sleep(0.1)
        else:
            raise AssertionError("hook not ready")
        yield "http://" + env["BIND"]
        assert process.poll() is None
    finally:
        process.terminate()
        process.wait(timeout=10)


def accept(env):
    assert __debug__
    with ExitStack() as resources:
        directory = Path(resources.enter_context(tempfile.TemporaryDirectory()))
        fixtures = directory / "fixtures"
        fixtures.mkdir()
        lab = dict(P2_SANDBOX="1", APP_ENV="development")
        vault = dict(PAYMENT_KEYS=json.dumps({"one": secrets.token_hex(32)}))
        hooks = dict(HOOK_KEYS=json.dumps({"one": secrets.token_hex(32)}))
        addr = "http://" + loopback()
        env.update(
            TEST_SHOP="disposable",
            ROUTING_LAB_SOURCE=str(fixtures),
            PORTAL_MAILBOX=str(directory),
            PORTAL_ORIGIN=addr,
            CONSOLE_ORIGIN="http://" + loopback(),
        )
        env["TEST_HUB"] = resources.enter_context(
            server(
                "hub-api",
                **lab,
                **vault,
                **hooks,
                COMMERCE_ENABLED="1",
                PAYMENT_KEY_ID="one",
                DATABASE_URL=env["DATABASE_URL"],
                CONSOLE_ORIGIN=env["CONSOLE_ORIGIN"],
                ROUTING_LAB_SOURCE=str(fixtures),
                ROUTING_SIGNING_KEY=secrets.token_hex(32),
                ROUTING_PUBLIC_ORIGIN=env["CONSOLE_ORIGIN"],
                ROUTING_ALLOWED_REPOS="fixture/three",
            )
        )
        env["TEST_PORTAL"] = resources.enter_context(
            server(
                "portal-api",
                **lab,
                PORTAL_ORIGIN=addr,
                PORTAL_MAILBOX=str(directory),
                PORTAL_WRITES="1",
                SUBSCRIPTION_ORIGIN=env["TEST_HUB"],
                PORTAL_KEY=env["PORTAL_KEY"],
                DATABASE_URL=env["PORTAL_URL"],
            )
        )
        env["HOOK_URL"] = resources.enter_context(
            private(
                "portal-api",
                "hook",
                **lab,
                **hooks,
                DATABASE_URL=env["HOOK_DATABASE_URL"],
            )
        )
        resources.enter_context(
            private(
                "portal-api",
                "settle",
                **lab,
                **vault,
                HOOK_URL=env["HOOK_URL"],
                DATABASE_URL=env["SETTLEMENT_URL"],
            )
        )
        resources.enter_context(
            private("hub-api", "fulfill", DATABASE_URL=env["FULFILL_URL"])
        )
        check(env, "shop_release")
        check(env, "shop_fixture", "catalog")
        check(env, "shop_contracts")
        check(env, "shop_recovery")
        check(env, "paths")


if __name__ == "__main__":
    with database() as env:
        check(env, "portal_db", "fresh")
        accept(env)
