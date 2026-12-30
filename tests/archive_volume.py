"""Insert 54,000 synthetic rows in one hour and five previous hours in local D1."""

import time, os, subprocess
from pathlib import Path
from lab import req, root, prefix, agent
from isolated import local_pg

docker, _ = local_pg()
base = Path(os.environ["LAB_D1"]).resolve()
assert str(base).startswith(str(root / ".local") + "/") and os.environ[
    "MONITOR_URL"
].startswith("http://127.0.0.1:")
tool = os.environ["LAB_WRANGLER"]
hour = int(time.time()) // 3600 * 3600 - 3600
# Use an alphabetically adjacent group and seed first so they share one cursor.
group = "bulk" + prefix
hosts = [group + str(i) for i in range(18)]
names = ",".join("('" + h + "')" for h in hosts)


def seed(q):
    subprocess.run(
        [
            tool,
            "d1",
            "execute",
            "hub-history",
            "--local",
            "--persist-to",
            str(base),
            "--command",
            q,
        ],
        cwd=root / "monitor-worker",
        capture_output=True,
        check=True,
        env={**os.environ, "WRANGLER_SEND_METRICS": "false"},
    )


seed(f"""WITH RECURSIVE slots(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM slots WHERE x<2999),
 fleet(name) AS (VALUES {names}) INSERT INTO metric_5m
 SELECT name,'source'||CAST(x/60 AS INTEGER),{hour}+60*(x%60),1,10,10,4,0,'{{"window":60}}' FROM fleet CROSS JOIN slots""")
seed(f"""WITH RECURSIVE slots(x) AS (VALUES(1) UNION ALL SELECT x+1 FROM slots WHERE x<5),
 fleet(name) AS (VALUES {names}) INSERT INTO metric_5m
 SELECT name,'source0',{hour}-3600*x,1,1,1,4,0,'{{"window":60}}' FROM fleet CROSS JOIN slots""")
start = time.monotonic()
for h in hosts:
    agent(h, group, ["monitor"])


def totals():
    q = f"""select count(*),sum((data->>'n')::int),sum((data->>'bytes')::int) from metric_1h where host like '{group}%' and hour between {hour - 5 * 3600} and {hour}"""
    return subprocess.check_output(
        docker + ["psql", "-U", "postgres", "-d", "hub", "-XAtc", q], text=True
    ).strip()


while time.monotonic() - start < 100:
    if totals() == "990|54090|216360":
        break
    time.sleep(1)
assert totals() == "990|54090|216360", totals()
out = req(
    f"/metrics?step=5m&source=source0&host={hosts[0]}&from={hour}&until={hour + 3600}"
)
assert len(out) == 60 and len(set(i["at"] for i in out)) == 60
print(
    "PASS local D1 54090 buckets across six hours (54000 in last hour), 990 rollups 216360 bytes, seconds",
    round(time.monotonic() - start, 3),
)
