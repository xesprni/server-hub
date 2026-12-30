"""Local-only D1 -> PostgreSQL integration with a page boundary and late data."""

import os
import subprocess
import time
from pathlib import Path

from e2e import agent, prefix, req, root

assert os.environ["MONITOR_URL"].startswith("http://127.0.0.1:")
db = os.environ["LAB_DB"]
assert db.startswith("hub-lab-layer-")
tool = Path(os.environ["LAB_WRANGLER"]).resolve()
directory = Path(os.environ["LAB_D1"]).resolve()
assert (
    directory.is_relative_to((root / ".local").resolve())
    if hasattr(directory, "is_relative_to")
    else str(directory).startswith(str(root / ".local") + "/")
)
hosts = [prefix + "bulk" + str(i) for i in range(3)]


def seed(sql):
    subprocess.run(
        [
            str(tool),
            "d1",
            "execute",
            "hub-history",
            "--local",
            "--persist-to",
            str(directory),
            "--command",
            sql,
        ],
        cwd=root / "monitor-worker",
        capture_output=True,
        check=True,
        env={**os.environ, "WRANGLER_SEND_METRICS": "false"},
    )


hour = int(time.time()) // 3600 * 3600 - 3600
for h in hosts:
    agent(h, prefix, ["monitor"])
names = ",".join("('" + h + "')" for h in hosts)
seed(f"""WITH RECURSIVE slots(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM slots WHERE x<359),
fleet(name) AS (VALUES {names}) INSERT INTO metric_5m
SELECT name,'probe'||CAST(x/12 AS INTEGER),{hour}+300*(x%12),2,6,5,10,0,'{{}}' FROM fleet CROSS JOIN slots""")


def verify(total):
    for _ in range(55):
        result = req(
            f"/metrics?source=probe0&host={hosts[0]}&from={hour}&until={hour + 3600}"
        )
        if result and result[0]["data"]["bytes"] == total:
            return
        time.sleep(1)
    raise RuntimeError("archive did not converge")


verify(120)


def counts():
    sql = f"""select count(*),sum((data->>'n')::int),sum((data->>'bytes')::int) from metric_1h where host like '{prefix}bulk%' and hour={hour}"""
    return subprocess.check_output(
        [
            "docker",
            "--context",
            os.environ.get("LAB_CONTEXT", "desktop-linux"),
            "exec",
            db,
            "psql",
            "-XAt",
            "-U",
            "postgres",
            "-d",
            "hub",
            "-c",
            sql,
        ],
        text=True,
    ).strip()


assert counts() == "90|2160|10800", counts()
seed(
    f"update metric_5m set bytes=20 where host='{hosts[0]}' and source='probe0' and at={hour}"
)
verify(130)
assert counts() == "90|2160|10810", counts()
print(
    "PASS D1 1080 rows -> PG 90 hourly, 2160 samples; correction 10800 -> 10810 without duplicates"
)
