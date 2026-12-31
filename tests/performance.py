"""Interleaved comparison. Creates two fresh databases in the dedicated local PG lab.
Both binaries must be trusted local builds, with the same profile and migrations.
"""

import os, json
import secrets
import socket
import statistics
import subprocess
import sys
import time
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import urlopen

from isolated import local_pg
from lock_samples import observe, results

docker, url = local_pg()
owner = os.environ["LAB_OWNER_URL"]
u = urlsplit(url)
assert (
    urlsplit(owner).hostname == "127.0.0.1"
    and urlsplit(owner).port == u.port
    and urlsplit(owner).username == "postgres"
    and owner.endswith("/hub")
    and not urlsplit(owner).query
)
suffix = secrets.token_hex(4)
cases = [
    ("before", str(Path(sys.argv[1]).resolve())),
    ("after", str(Path(sys.argv[2]).resolve())),
]
machine = sys.argv[3:] == ["--machine"]
saved = []
values = {}
try:
    for label, exe in cases:
        database = "compare_" + label + "_" + suffix
        subprocess.run(docker + ["createdb", "-U", "postgres", database], check=True)
        with socket.socket() as reservation:
            reservation.bind(("127.0.0.1", 0))
            bind = "127.0.0.1:" + str(reservation.getsockname()[1])
        fixture_key = secrets.token_hex(32)
        env = {
            "PATH": os.environ["PATH"],
            "BIND": bind,
            "DATABASE_URL": url[:-3] + database,
            "BOOTSTRAP_KEY": fixture_key,
            "CONSOLE_ORIGIN": "http://127.0.0.1:5173",
            "TEST_HUB": "http://" + bind,
        }
        subprocess.run(
            [exe, "migrate"],
            check=True,
            env={**env, "DATABASE_URL": owner[:-3] + database},
        )
        grants = (
            Path("deploy/runtime.sql").read_text().split("GRANT USAGE ON SCHEMA", 1)[1]
        )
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
                database,
            ],
            input=("BEGIN; GRANT USAGE ON SCHEMA" + grants).encode(),
            check=True,
        )
        env.pop("BOOTSTRAP_KEY")
        if machine:
            env["NODE_CONTACT_SECONDS"] = "1"

        server = subprocess.Popen([exe], env=env, stdout=subprocess.DEVNULL)
        saved.append(server)
        for _ in range(60):
            assert server.poll() is None
            try:
                if urlopen(env["TEST_HUB"] + "/ready", timeout=1).status == 200:
                    break
            except OSError:
                time.sleep(0.1)
        env["BOOTSTRAP_KEY"] = fixture_key
        values[label] = (env, [])
        print(label, database)
    watch = observe(docker, ["compare_" + k + "_" + suffix for k in values])
    for j in range(6):
        for label in ["before", "after"] if j % 2 == 0 else ["after", "before"]:
            env, items = values[label]
            if machine:
                data = json.loads(
                    subprocess.check_output(["node", "tests/machine_load.mjs"], env=env)
                )
                machine_id = int(data["machine"])
                database = "compare_" + label + "_" + suffix
                counts = subprocess.check_output(
                    docker
                    + [
                        "psql",
                        "-U",
                        "postgres",
                        "-d",
                        database,
                        "-XAtc",
                        f"SELECT count(*),count(seen),count(*) FILTER(WHERE synced>0),(SELECT count(*) FROM reports WHERE node IN (SELECT id FROM nodes WHERE machine={machine_id})) FROM nodes WHERE machine={machine_id}",
                    ],
                    text=True,
                ).strip()
                assert counts == "30|30|30|90", counts
                print(
                    label,
                    j,
                    data["rps"],
                    "WS",
                    *data["ws"],
                    "billing",
                    *data["reports"],
                    "contacts and unique rows",
                    counts,
                )
                if j:
                    items.append([data["rps"], *data["ws"], *data["reports"]])
                continue
            sample = subprocess.check_output(
                [
                    sys.executable,
                    "-c",
                    "import e2e;print(e2e.work);e2e.subscription(benchmark=True)",
                ],
                env=env,
                cwd=Path(__file__).parent,
                text=True,
            )
            line = next(x for x in sample.splitlines() if x.startswith("reports "))
            print(label, j, sample.splitlines()[0], line)
            if j:
                items.append([float(line.split()[i]) for i in (3, 5, -2, -1)])
    results(watch)
    print(
        "PASS 576 snapshots of 30 nodes, 2160 billing requests, zero errors, 90 unique reports and 1260 bytes checked per round"
        if machine
        else "PASS 4800 reports incl warmup, zero errors, 200 distinct inserts and 10000 bytes checked per round"
    )
    for label, (_, items) in values.items():
        print(
            label,
            "median combined rps WS rps/p50/p95 report rps/p50/p95"
            if machine
            else "median sec rps p50 p95",
            *[statistics.median(x) for x in zip(*items)],
        )
finally:
    for server in saved:
        server.terminate()
        server.wait(timeout=10)
