"""Fail closed before any database setup or observation. Credentials stay in process env."""

import os, subprocess, re
from urllib.parse import urlsplit
from pathlib import Path


def local_engine():
    context = os.getenv("LAB_CONTEXT", "default")
    if context not in ("desktop-linux", "default"):
        raise RuntimeError("explicit local test context required")
    docker = ["docker", "--context", context]
    address = subprocess.check_output(
        docker
        + ["context", "inspect", context, "--format", "{{.Endpoints.docker.Host}}"],
        text=True,
    )
    if not address.startswith("unix://"):
        raise RuntimeError("local engine required")
    return docker


def linux_agent():
    arch = os.getenv("LAB_LINUX_ARCH", "aarch64")
    assert arch in ("aarch64", "x86_64") and __debug__
    path = (
        Path(__file__).resolve().parents[1]
        / "target"
        / (arch + "-unknown-linux-gnu")
        / "debug/agent"
    )
    if not path.is_file() or path.resolve() != path:
        raise RuntimeError("build the selected local Linux Agent")
    return path, arch


def local_pg():
    db = os.environ["LAB_DB"]
    context = os.getenv("LAB_CONTEXT", "default")
    url = os.environ["DATABASE_URL"]
    p = urlsplit(url)
    if not (
        __debug__
        and re.fullmatch(r"hub-lab-layer-[a-zA-Z0-9_-]+", db)
        and context in ("desktop-linux", "default")
        and p.scheme in ("postgres", "postgresql")
        and p.hostname == "127.0.0.1"
        and p.username == "hub_app"
        and p.path == "/hub"
        and not p.query
        and not p.fragment
        and p.port
    ):
        raise RuntimeError("a dedicated loopback hub_app lab is required")
    docker = local_engine()
    if (
        subprocess.check_output(docker + ["port", db, "5432/tcp"], text=True).strip()
        != f"127.0.0.1:{p.port}"
    ):
        raise RuntimeError("local PG port mismatch")
    return docker + ["exec", db], url


def run_app(database, fixture, exe=None):
    import socket, time
    from urllib.request import build_opener, ProxyHandler

    if database != "hub" and not re.fullmatch(r"restore_[0-9]+", database):
        raise RuntimeError("invalid lab database")
    _, url = local_pg()
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        address = "127.0.0.1:" + str(sock.getsockname()[1])
    os.environ["TEST_HUB"] = "http://" + address
    env = {
        "PATH": os.environ["PATH"],
        "BIND": address,
        "DATABASE_URL": url[:-3] + database,
        "CONSOLE_ORIGIN": "http://127.0.0.1:5173",
    }
    proc = subprocess.Popen(
        [exe or Path(__file__).resolve().parents[1] / "target/debug/hub-api"],
        env=env,
        stdout=subprocess.DEVNULL,
    )
    try:
        for i in range(50):
            if proc.poll() is not None:
                raise RuntimeError("test app stopped")
            try:
                with build_opener(ProxyHandler({})).open(
                    os.environ["TEST_HUB"] + "/ready", timeout=1
                ) as r:
                    assert r.status == 200
                return fixture()
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("local test app timed out")
    finally:
        proc.terminate()
        proc.wait(timeout=6)


if __name__ == "__main__":
    local_pg()


def scratch(kind):
    import secrets

    assert kind in ("outage", "latency", "upgrade")
    docker, url = local_pg()
    from urllib.parse import urlsplit

    db = kind + "_" + secrets.token_hex(4)
    owner = os.environ["LAB_OWNER_URL"]
    assert (
        urlsplit(owner).hostname == "127.0.0.1"
        and urlsplit(owner).port == urlsplit(url).port
        and urlsplit(owner).username == "postgres"
        and owner.endswith("/hub")
        and not urlsplit(owner).query
    )
    subprocess.run(docker + ["createdb", "-U", "postgres", db], check=True)
    url = url[:-3] + db
    subprocess.run(
        ["target/debug/hub-api", "migrate"],
        env={
            "PATH": os.environ["PATH"],
            "DATABASE_URL": owner[:-3] + db,
            "BOOTSTRAP_KEY": os.environ["BOOTSTRAP_KEY"],
        },
        check=True,
    )
    from pathlib import Path

    grants = Path("deploy/runtime.sql").read_text().split("GRANT USAGE ON SCHEMA", 1)[1]
    subprocess.run(
        docker[:-1]
        + [
            "-i",
            docker[-1],
            "psql",
            "-Xq",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            "-d",
            db,
        ],
        input=("BEGIN; GRANT USAGE ON SCHEMA" + grants).encode(),
        check=True,
    )
    print(db)
    return docker, url, db
