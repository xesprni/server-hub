"""Exercise portal DB, role and HTTP contracts with disposable Docker resources only."""

import os
import secrets
import socket
import subprocess
import tempfile
import time
from contextlib import contextmanager, ExitStack
from urllib.request import build_opener, ProxyHandler
from isolated import local_engine

assert __debug__
docker = local_engine()
base = {"PATH": os.environ["PATH"]}
http = build_opener(ProxyHandler({}))


def engine(*args, env=None):
    return subprocess.check_output(docker + list(args), env=env, text=True).strip()


@contextmanager
def database(create=True):
    # Auto-allocated, published on loopback only. Never attach a supplied volume.
    name = "hub-lab-layer-p1-" + secrets.token_hex(10)
    variables = (
        "POSTGRES_PASSWORD",
        "HUB_MIGRATION_KEY",
        "PORTAL_MIGRATION_KEY",
        "APP_KEY",
        "PORTAL_APP_KEY",
        "BOOTSTRAP_KEY",
        "PORTAL_KEY",
        "SETTLEMENT_KEY",
        "HOOK_KEY",
        "FULFILL_KEY",
    )
    keys = {k: secrets.token_hex(32) for k in variables}
    with ExitStack() as stack:
        assert not engine("volume", "ls", "-q", "--filter", "name=" + name)
        network = engine(
            "network",
            "create",
            "--subnet",
            f"10.{secrets.randbelow(240) + 10}.{secrets.randbelow(250)}.0/28",
            name,
        )
        stack.callback(engine, "network", "rm", network)
        volume = engine("volume", "create", name)
        stack.callback(engine, "volume", "rm", volume)
        container = engine(
            "run",
            "-d",
            "--name",
            name,
            "--network",
            network,
            "--mount",
            "type=volume,source=" + volume + ",target=/var/lib/postgresql",
            "-p",
            "127.0.0.1::5432",
            "-e",
            "POSTGRES_DB=hub" if create else "POSTGRES_DB=postgres",
            "-e",
            "POSTGRES_PASSWORD",
            "postgres:18",
            "-c",
            "log_min_error_statement=panic",
            "-c",
            "log_parameter_max_length_on_error=0",
            "-c",
            "shared_preload_libraries=pg_stat_statements",
            env={**os.environ, "POSTGRES_PASSWORD": keys["POSTGRES_PASSWORD"]},
        )
        stack.callback(engine, "rm", "-f", container)
        assert engine("inspect", "-f", "{{range .Mounts}}{{.Type}}{{end}}", container) == "volume"
        endpoint = engine("port", container, "5432/tcp")
        assert endpoint.startswith("127.0.0.1:") and endpoint[10:].isdigit()
        for _ in range(80):
            if not subprocess.run(
                docker
                + [
                    "exec",
                    container,
                    "pg_isready",
                    "-h",
                    "127.0.0.1",
                    "-U",
                    "postgres",
                    "-d",
                    "postgres",
                ],
                capture_output=True,
            ).returncode:
                break
            time.sleep(0.25)
        else:
            raise RuntimeError("database not ready")
        for variable, role, key in (
            ("DATABASE_URL", "hub_app", "APP_KEY"),
            ("LAB_OWNER_URL", "postgres", "POSTGRES_PASSWORD"),
            ("HUB_MIGRATION_URL", "hub_migrator", "HUB_MIGRATION_KEY"),
            ("PORTAL_MIGRATION_URL", "portal_migrator", "PORTAL_MIGRATION_KEY"),
            ("PORTAL_URL", "portal_runtime", "PORTAL_APP_KEY"),
            ("HOOK_DATABASE_URL", "portal_hook", "HOOK_KEY"),
            ("SETTLEMENT_URL", "portal_settlement", "SETTLEMENT_KEY"),
            ("FULFILL_URL", "hub_fulfill", "FULFILL_KEY"),
        ):
            keys[variable] = f"postgres://{role}:{keys[key]}@{endpoint}/hub"
        yield {**os.environ, **keys, "LAB_DB": name}


def loopback():
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        return "127.0.0.1:" + str(sock.getsockname()[1])


@contextmanager
def server(app, **options):
    address = loopback()
    process = subprocess.Popen(
        ["target/debug/" + app],
        env={**base, **options, "BIND": address},
        stdout=subprocess.DEVNULL,
    )
    try:
        for _ in range(80):
            if process.poll() is not None:
                raise RuntimeError(app + " startup failed")
            try:
                with http.open("http://" + address + "/ready", timeout=1) as r:
                    if r.status == 200:
                        break
            except OSError:
                pass
            time.sleep(0.15)
        else:
            raise RuntimeError(app + " not ready")
        yield "http://" + address
    finally:
        process.terminate()
        process.wait(timeout=10)


def check(env, *args):
    subprocess.run(
        ["python3", "tests/" + args[0] + ".py", *args[1:]], env=env, check=True
    )


def proxy_cases(env):
    # This cluster was just created and contains no other traffic.
    docker_cmd = docker + ["exec", env["LAB_DB"]]
    for mode, ranges in (
        ("direct", ""),
        ("untrusted", "192.0.2.0/24"),
        ("trusted", "127.0.0.1/32"),
    ):
        origin = "http://" + loopback()
        with server(
            "portal-api",
            DATABASE_URL=env["PORTAL_URL"],
            PORTAL_WRITES="1",
            PORTAL_KEY=env["PORTAL_KEY"],
            PORTAL_ORIGIN=origin,
            CLIENT_IP_HEADER="X-Test-Client",
            TRUSTED_PROXY_CIDRS=ranges,
        ) as api:
            subprocess.run(
                ["node", "tests/portal-proxy.mjs", mode],
                env={**base, "PORTAL_ORIGIN": origin, "TEST_PORTAL": api},
                check=True,
            )
        subprocess.run(
            docker_cmd
            + [
                "psql",
                "-Xq",
                "-v",
                "ON_ERROR_STOP=1",
                "-U",
                "postgres",
                "-d",
                "hub",
                "-c",
                "TRUNCATE portal.rate_limits",
            ],
            check=True,
        )


def contracts(env):
    env["PORTAL_ORIGIN"] = "http://" + loopback()
    with tempfile.TemporaryDirectory() as directory:
        env["PORTAL_MAILBOX"] = directory
        config = {k: env[k] for k in ["PORTAL_KEY", "PORTAL_ORIGIN", "PORTAL_MAILBOX"]}
        with server(
            "portal-api", DATABASE_URL=env["PORTAL_URL"], PORTAL_WRITES="1", **config
        ) as api:
            env["TEST_PORTAL"] = api
            check(env, "portal_auth")
            check(env, "portal_races")
            for enabled in ("0", "1"):
                with server(
                    "hub-api",
                    DATABASE_URL=env["DATABASE_URL"],
                    CONSOLE_ORIGIN="http://" + loopback(),
                    COMMERCE_ENABLED=enabled,
                ) as hub:
                    env["TEST_HUB"] = hub
                    check(env, "commerce", "on" if enabled == "1" else "off")
                    if enabled == "1":
                        check(env, "commerce_groups")


if __name__ == "__main__":
    for variant in ("fresh", "upgrade"):
        with database() as env:
            check(env, "portal_db", variant)
            check(env, "schema")
            proxy_cases(env)
            contracts(env)
