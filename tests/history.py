"""Seed synthetic, hour-aligned windows on a dedicated Docker Desktop PostgreSQL lab."""

import os
import subprocess

from e2e import agent, prefix, req, role

db = os.environ["LAB_DB"]
assert db.startswith("hub-lab-")
host = prefix + "history"
agent(host, prefix, ["monitor"])
# October 2026 has a full 31-day UTC month. A 45-day series skips one hour
# before the month and includes a partial hour; misses are not failures.
until = 1793491200
start = until - 45 * 86400
assert until % 3600 == 0
sql = f"""INSERT INTO metric_1h(host,source,hour,data)
SELECT '{host}','host',h,jsonb_build_object('n',5,'failed',1,'bytes',100,'avg',20,'coverage',CASE WHEN h={start}+3600 THEN 0.5 ELSE 1 END)
FROM generate_series({start}+3600,{until}-3600,3600) h;"""
subprocess.run(
    [
        "docker",
        "--context",
        os.environ.get("LAB_CONTEXT", "desktop-linux"),
        "exec",
        "-i",
        db,
        "psql",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "-d",
        "hub",
    ],
    input=sql,
    text=True,
    check=True,
)


def query(days):
    return req(
        f"/metrics/summary?host={host}&from={until - days * 86400}&until={until}"
    )


month = query(31)
assert month["hours"] == 744 and month["bytes"] == 74400 and month["coverage"] == 1
trend = query(45)
assert trend["hours"] == 1080 and trend["missing"] == 1 and trend["success"] == 0.8
assert trend["rows"][0]["missing"] and trend["rows"][1]["coverage"] == 0.5
assert abs(trend["coverage"] - 1078.5 / 1080) < 1e-8
print(
    "PASS 31 days",
    month["bytes"],
    "bytes, 45 days",
    trend["hours"],
    "hours, missing",
    trend["missing"],
    "coverage",
    trend["coverage"],
    "success",
    trend["success"],
)
readonly = role("observer", ["monitor"])
req(
    "/monitor-settings",
    {"window": 300, "retention": 30},
    key=readonly,
    method="PUT",
    status=403,
)
assert (
    req("/monitor-settings", {"window": 300, "retention": 30}, method="PUT")["window"]
    == 300
)
print("PASS retention and aggregation settings, RBAC")
