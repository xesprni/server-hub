"""Load built assets through each configured Worker inside the loopback PG lab."""

import os
import shutil
import signal
import subprocess
import tempfile
import time
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

from bootstrap_ci import service
from portal_ci import http, loopback, server


def local(url):
    a = urlsplit(url)
    assert (
        a.hostname == "127.0.0.1"
        and a.port
        and url == "http://127.0.0.1:" + str(a.port)
    )
    return str(a.port)


@contextmanager
def worker(directory, origin, variables):
    binary = os.environ.get("LAB_WRANGLER") or shutil.which("wrangler")
    if not binary:
        raise RuntimeError("Local Wrangler required for edge tests")
    cmd = (["node", binary] if binary.endswith(".js") else [binary]) + [
        "dev",
        "--config",
        "wrangler.toml",
        "--local",
        "--ip",
        "127.0.0.1",
        "--port",
        local(origin),
        "--inspector-port",
        loopback().split(":")[1],
        "--persist-to",
        str(directory / ".state"),
        "--no-live-reload",
        "--show-interactive-dev-session=false",
    ]
    for key, value in variables.items():
        local(value)
        cmd.extend(["--var", key + ":" + value])
    # Worker sees no profile, deployment tokens, live bindings or lab credentials.
    env = {
        "HOME": str(directory),
        "PATH": os.environ["PATH"],
        "TMPDIR": str(directory),
        "WRANGLER_SEND_METRICS": "false",
        "WRANGLER_DISABLE_AUTO_UPDATE": "true",
        "CI": "true",
        "CLOUDFLARE_LOAD_DEV_VARS_FROM_DOT_ENV": "false",
    }
    with subprocess.Popen(
        cmd, cwd=directory, env=env, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL
    ) as process:
        try:
            for _ in range(120):
                if process.poll() is not None:
                    raise RuntimeError("Local Worker failed")
                try:
                    with http.open(origin + "/", timeout=1) as r:
                        assert (
                            r.status == 200
                            and "frame-ancestors"
                            in r.headers["content-security-policy"]
                        )
                        break
                except OSError:
                    time.sleep(0.15)
            else:
                raise RuntimeError("Worker did not become ready")
            yield
        finally:
            if process.poll() is None:
                process.send_signal(signal.SIGINT)
            process.wait(timeout=20)


@contextmanager
def built(app, origin, variables, verify):
    assert __debug__ and os.environ["LAB_DB"].startswith("hub-lab-layer-p1-")
    config = {k: os.environ[k] for k in ("PATH", "HOME", "TMPDIR") if k in os.environ}
    if app == "console":
        config.update(
            {"VITE_" + k.removesuffix("_ORIGIN"): v for k, v in variables.items()}
        )
    subprocess.run(
        ["npm", "run", "build"],
        cwd=app,
        env=config,
        stdout=subprocess.DEVNULL,
        check=True,
    )
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp) / app
        folder.mkdir()
        for name in ("edge.js", "wrangler.toml"):
            shutil.copyfile(Path(app, name), folder / name)
        shared = folder.parent / "shared/web"
        shared.mkdir(parents=True)
        shutil.copyfile("shared/web/static-notices.mjs", shared / "static-notices.mjs")
        shutil.copytree(Path(app, "dist"), folder / "dist")
        check = ["node", "tests/live-notices.mjs", app, origin]
        with worker(folder, origin, variables):
            if verify:
                subprocess.run(check, check=True)
            yield
        if verify:
            # Only remove this isolated export's copy, never the build tree.
            (folder / "dist/LICENSE").unlink()
            with worker(folder, origin, variables):
                subprocess.run([*check, "missing"], check=True)


@contextmanager
def console_edge(hub, origin, customer=False):
    local(hub)
    if customer:
        portal = "http://" + loopback()
        app, config = service(True, True)
        with (
            server(app, **config) as api,
            built("portal", portal, {"PORTAL_ORIGIN": portal, "PORTAL_API": api}, True),
        ):
            env = {
                k: os.environ[k]
                for k in ["HOME", "PATH", "TMPDIR", "PLAYWRIGHT"]
                if k in os.environ
            }
            subprocess.run(
                ["node", "tests/browser-routing-portal.mjs"],
                env=dict(env, TEST_PORTAL_SITE=portal),
                check=True,
            )
    with built("console", origin, {"HUB_ORIGIN": hub, "MONITOR_ORIGIN": hub}, customer):
        yield
