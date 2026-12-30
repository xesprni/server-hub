"""Local-only D1 -> PostgreSQL integration with a page boundary and late data."""

import os
import subprocess
import time
from pathlib import Path

from lab import agent, prefix, req, root, Request, urlopen
from isolated import local_pg
import json

docker, _ = local_pg()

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


def sql(q):
    return subprocess.check_output(
        docker
        + [
            "psql",
            "-XAtq",
            "-v",
            "ON_ERROR_STOP=1",
            "-U",
            "postgres",
            "-d",
            "hub",
            "-c",
            q,
        ],
        text=True,
    ).strip()


def call(path, obj, key=os.environ["CONTROL_KEY"]):
    with urlopen(
        Request(
            os.environ["MONITOR_URL"] + "/" + path,
            json.dumps(obj).encode(),
            headers={
                "Authorization": "Bearer " + key,
                "Content-Type": "application/json",
            },
        ),
        timeout=8,
    ) as r:
        return json.load(r)


def wait(test):
    for _ in range(110):
        if test():
            return
        time.sleep(0.25)
    raise AssertionError("mixed archive did not converge")


a, b = [prefix + x for x in ["renew", "old"]]
hour = int(time.time()) // 3600 * 3600 - 3600
agent(a, prefix, ["monitor"])
req("/hosts/" + a + "/revoke", {})
ticket = req("/enrollments", {"host": a, "group": prefix})["enrollment"]
current = req(
    "/agent/register",
    {
        "protocol": 1,
        "version": "one",
        "arch": "aarch64",
        "os": "linux",
        "caps": ["monitor"],
    },
    ticket,
)
agent(b, prefix, ["monitor"])
wait(lambda: all(req("/alert-rules?host=" + h)["synced"] for h in (a, b)))
call(
    "sample",
    {
        "seq": 1,
        "at": int(time.time()),
        "host": a,
        "samples": [{"source": "host", "value": 4}],
    },
    current["monitor"],
)


def frame(n):
    return json.dumps(
        {
            "host": {
                "step": 300,
                "n": 1,
                "bytes": n,
                "total": 2,
                "peak": 2,
                "failed": 0,
                "detail": {},
            }
        }
    )


seed(f"""INSERT INTO metric_5m VALUES ('{a}','host',{hour},1,2,2,111,0,'{{}}'),('{b}','host',{hour},1,2,2,7,0,'{{}}');
INSERT INTO metric_frames VALUES ({hour + 300},'{a}',1,'{frame(5)}'),({hour + 300},'{a}',0,'{frame(121)}'),({hour},'{a}',1,'{frame(3)}');
""")


def counts():
    return sql(
        f"SELECT host,data->>'generation',data->>'bytes',data->>'n',until_hour>={hour + 3600} FROM metric_1h JOIN archive_cursors USING(host) WHERE host IN ('{a}','{b}') AND source='host' AND hour={hour} ORDER BY host DESC"
    )


rows = call("history", {"hosts": [a, b], "from": hour, "until": hour + 3600})
print(
    "D1 epochs",
    [v.get("generation") for v in rows],
    "bytes",
    [v["bytes"] for v in rows],
    flush=True,
)
try:
    wait(lambda: counts() == f"{a}|1|8|2|t\n{b}|0|7|1|t")
finally:
    print("PG hourly", counts().replace(a, "renewed").replace(b, "legacy"))
assert [v["generation"] for v in rows] == [0, 1, 1]
seed(
    f"UPDATE metric_frames SET payload='{frame(8)}' WHERE host='{a}' AND at={hour} AND generation=1"
)
wait(lambda: counts() == f"{a}|1|13|2|t\n{b}|0|7|1|t")
print(
    "PASS mixed epochs, current sample, legacy and stale overlap, out-of-order windows, corrected replay and both cursors"
)


def feed(h):
    return int(sql(f"SELECT incident_cursor FROM hosts WHERE id='{h}'"))


def events(h):
    return int(
        sql(
            f"SELECT count(*) FROM incidents WHERE host='{h}' AND id LIKE '{prefix}inc%'"
        )
    )


# Gate the real local D1 reader so partial delivery is deterministic.
call("usage", {"lab": "set", "faults": ["incremental"]})
initial = feed(a)
try:
    seed(f"""WITH RECURSIVE series(n) AS (VALUES(0) UNION ALL SELECT n+1 FROM series WHERE n<204)
INSERT INTO incidents SELECT '{prefix}inc'||n,'{a}',{hour}-n,json_object('id','{prefix}inc'||n,'host','{a}','at',{hour}-n,'generation',1,'muted',1),1 FROM series;
INSERT INTO incidents VALUES ('{prefix}incold','{a}',{hour},json_object('id','{prefix}incold','host','{a}','at',{hour}),1);
INSERT INTO incidents VALUES ('{prefix}incother','{b}',{hour},json_object('id','{prefix}incother','host','{b}','at',{hour}),1);
INSERT INTO incident_feed(id,host,generation) SELECT id,host,coalesce(json_extract(data,'$.generation'),0) FROM incidents WHERE id LIKE '{prefix}inc%' ORDER BY rowid ON CONFLICT DO NOTHING;""")
    time.sleep(3.5)
    assert feed(a) == initial and events(a) == 0
    call("usage", {"lab": "set", "paused": {"host": a, "after": initial}})
    wait(lambda: events(a) > 0)
    partial = feed(a)
    assert initial < partial and 0 < events(a) <= 200
    time.sleep(3.5)
    assert feed(a) == partial and events(a) < 205
    print("PASS delayed second page, first transaction retained", events(a))
finally:
    call("usage", {"lab": "set", "faults": []})
wait(lambda: events(a) == 205 and events(b) == 1)
after = feed(a)
assert after > initial
page = call("incidents", {"hosts": [a, b], "epochs": {a: 0, b: 0}, "after": 0})
assert page["epochs"] == {b: 0} and [e["host"] for e in page["events"]] == [b]
sql(f"UPDATE hosts SET incident_cursor=0 WHERE id='{a}'")
wait(lambda: feed(a) >= after)
assert events(a) == 205 and events(b) == 1
print(
    "PASS failed feed cursor frozen, 205+1 backfill, stale neighbor isolated, independent cursors, replay no duplicates"
)

# First contact after a six-hour Hub gap. All slots are synthetic, not a six-hour wall clock test.
third = prefix + "continuous"
seed(f"""WITH RECURSIVE slots(x) AS (VALUES(0) UNION ALL SELECT x+1 FROM slots WHERE x<71)
INSERT INTO metric_5m SELECT '{third}','host',{hour - 5 * 3600}+300*x,1,1,1,17,0,'{{}}' FROM slots""")
agent(third, prefix, ["monitor"])


def continuous():
    return sql(
        f"SELECT count(*),min((data->>'windows')::int),sum((data->>'bytes')::int) FROM metric_1h WHERE host='{third}'"
    )


wait(lambda: continuous() == "6|12|1224")
sql(f"UPDATE archive_cursors SET until_hour={hour - 5 * 3600} WHERE host='{third}'")
wait(
    lambda: (
        sql(f"SELECT until_hour FROM archive_cursors WHERE host='{third}'")
        == str(hour + 3600)
    )
)
assert continuous() == "6|12|1224"
print(
    "PASS synthetic six-hour gap, 72 windows to six hours, rewind and replay still 1224 bytes"
)
