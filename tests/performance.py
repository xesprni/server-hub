"""Interleaved comparison. Creates two fresh databases in the dedicated local PG lab.
Both binaries must be trusted local builds, with the same profile and migrations.
"""

import os
import secrets
import socket
import statistics
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen

db = os.environ["LAB_DB"]
assert db.startswith("hub-lab-layer-")
url = os.environ["DATABASE_URL"]
assert urlsplit(url).hostname == "127.0.0.1" and url.endswith("/hub")
docker = [
    "docker",
    "--context",
    os.environ.get("LAB_CONTEXT", "desktop-linux"),
    "exec",
    db,
]
assert (
    subprocess.check_output(
        docker + ["psql", "-U", "postgres", "-Atc", "select 1"]
    ).strip()
    == b"1"
)
suffix = secrets.token_hex(4)
cases = [
    ("before", str(Path(sys.argv[1]).resolve())),
    ("after", str(Path(sys.argv[2]).resolve())),
]
saved = []
values = {}
try:
    for label, exe in cases:
        database = "compare_" + label + "_" + suffix
        subprocess.run(docker + ["createdb", "-U", "postgres", database], check=True)
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            bind = "127.0.0.1:" + str(reservation.getsockname()[1])
        env = {
            "PATH": os.environ["PATH"],
            "BIND": bind,
            "DATABASE_URL": url[:-3] + database,
            "BOOTSTRAP_KEY": secrets.token_hex(32),
            "CONSOLE_ORIGIN": "http://127.0.0.1:5173",
            "TEST_HUB": "http://" + bind,
        }
        subprocess.run([exe, "migrate"], check=True, env=env)
        server = subprocess.Popen([exe], env=env, stdout=subprocess.DEVNULL)
        saved.append(server)
        for _ in range(60):
            assert server.poll() is None
            try:
                if urlopen(env["TEST_HUB"] + "/ready", timeout=1).status == 200:
                    break
            except OSError:
                time.sleep(0.1)
        values[label] = (env, [])
        print(label, database)
    for j in range(6):
        for label in ["before", "after"] if j % 2 == 0 else ["after", "before"]:
            env, items = values[label]
            sample = subprocess.check_output(
                [sys.executable, "-c", "import e2e;print(e2e.work);e2e.subscription()"],
                env=env,
                cwd=Path(__file__).parent,
                text=True,
            )
            line = next(x for x in sample.splitlines() if x.startswith("reports "))
            print(label, j, sample.splitlines()[0], line)
            if j:
                items.append([float(line.split()[i]) for i in (3, 5, -2, -1)])
    for label, (_, items) in values.items():
        print(
            label,
            "median sec rps p50 p95",
            *[statistics.median(x) for x in zip(*items)],
        )
finally:
    for server in saved:
        server.terminate()
        server.wait(timeout=10)
