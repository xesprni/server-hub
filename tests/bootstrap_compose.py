"""Exercise the shipped Compose topology with two prebuilt local images."""

import json
import os
import secrets
import subprocess
import time
import tempfile
from urllib.request import build_opener, ProxyHandler
from isolated import local_engine

assert __debug__
docker = local_engine()
project = "hub-lab-layer-compose-" + secrets.token_hex(10)
config = {
    "PATH": os.environ["PATH"],
    "HUB_IMAGE": os.environ["HUB_IMAGE"],
    "PORTAL_IMAGE": os.environ["PORTAL_IMAGE"],
    "DB_NAME": "compose_target",
    "CONSOLE_ORIGIN": "https://console.example.invalid",
    "PORT": "0",
    "PORTAL_PORT": "0",
    "HOOK_PORT": "0",
}
for key in (
    "DB_OWNER_KEY",
    "DB_APP_KEY",
    "PORTAL_APP_KEY",
    "BOOTSTRAP_KEY",
    "SETTLEMENT_KEY",
    "HOOK_KEY",
    "FULFILL_KEY",
    "PORTAL_KEY",
):
    config[key] = secrets.token_hex(32)
compose = docker + [
    "compose",
    "--project-name",
    project,
    "--env-file",
    os.devnull,
    "--file",
    "deploy/compose.yaml",
    "--profile",
    "portal",
]


def run(*args):
    return subprocess.check_output(
        compose + list(args), env=config, text=True, stderr=subprocess.PIPE, timeout=180
    ).strip()


def probe(service, port):
    published = run("port", service, port)
    assert published.startswith("127.0.0.1:") and published[10:].isdigit()
    opener = build_opener(ProxyHandler({}))
    for _ in range(80):
        try:
            with opener.open("http://" + published + "/ready", timeout=1) as response:
                assert response.status == 200
                return
        except OSError:
            time.sleep(0.25)
    raise AssertionError("Compose readiness failed for " + service)


services = json.loads(run("--profile", "payments", "config", "--format", "json"))["services"]
for name, definition in services.items():
    for volume in definition.get("volumes", []):
        assert volume["type"] == "volume" and name == "postgres"
    env = definition.get("environment", {})
    if name not in ("migrate", "postgres"):
        assert "BOOTSTRAP_DATABASE_URL" not in env
        assert "BOOTSTRAP_KEY" not in env
        assert config["DB_OWNER_KEY"] not in str(env)
        assert definition["depends_on"]["migrate"]["condition"] == "service_completed_successfully"
assert services["migrate"]["command"] == ["migrate"]
assert not run("ps", "--all", "--quiet")
assert not subprocess.check_output(docker + ["volume", "ls", "-q", "--filter", "name=" + project])
# Small, isolated ranges avoid consuming Docker Desktop's default address pools.
override = tempfile.NamedTemporaryFile(mode="w", suffix=".yaml")
json.dump(
    {
        "networks": {
            network: {
                "ipam": {
                    "config": [
                        {"subnet": f"10.{10 + secrets.randbelow(220)}.{secrets.randbelow(250)}.0/28"}
                    ]
                }
            }
            for network in ("storage", "customers", "operations", "payment")
        }
    },
    override,
)
override.flush()
compose.extend(["--file", override.name])
try:
    run("up", "--detach", "--pull", "never", "--no-build")
    probe("hub", "8080")
    probe("portal-api", "8081")
    assert run("ps", "--status", "running", "--quiet", "delivery")
    assert (
        run(
            "exec",
            "-T",
            "postgres",
            "psql",
            "-XAt",
            "-U",
            "postgres",
            "-d",
            config["DB_NAME"],
            "-c",
            "SELECT count(*) FROM public._sqlx_migrations; SELECT count(*) FROM portal._sqlx_migrations; "
            "SELECT count(*) FROM pg_stat_activity WHERE backend_type='client backend' "
            "AND usename='postgres' AND pid<>pg_backend_pid()",
        )
        == "21\n32\n0"
    )
    run("run", "--rm", "--no-deps", "--pull", "never", "migrate")
    run("restart", "hub", "portal-api")
    probe("hub", "8080")
    probe("portal-api", "8081")
    print("PASS Compose cold and restart, both APIs, delivery, migrate replay, no privileged sessions")
finally:
    run("down", "--volumes", "--timeout", "3")
    override.close()
