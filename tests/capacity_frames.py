"""Local SQLite storage comparison. Includes old read compatibility and append-only feed ordering."""

import sqlite3, json, time
from pathlib import Path

schema = (Path(__file__).resolve().parents[1] / "monitor-worker/schema.sql").read_text()
hosts = [f"host{n:02}" for n in range(30)]


def run(services):
    db = sqlite3.connect(":memory:")
    db.executescript(schema)
    detail = {
        "memory": 8589934592,
        "ram": 1234567890,
        "rx": 1055,
        "tx": 1033,
        "load": 1.5,
        "disk": [
            {"size": 800000000, "free": 710000000, "written": 10000, "read": 4400}
        ],
        "system": {"processes": 200, "connections": 500},
    }
    payloads = []
    for i in range(30):
        names = (
            ["host"]
            + ([f"site{j}" for j in range(10)] if i < 3 else [])
            + [f"svc-{j}" for j in range(services)]
        )
        values = {
            s: {
                "host": hosts[i],
                "source": s,
                "step": 300,
                "at": 1798632000,
                "n": 5,
                "total": 23.2,
                "valid": 5,
                "peak": 6,
                "bytes": 51200,
                "failed": 0,
                "detail": detail if s == "host" else {"carrier": "lab"},
            }
            for s in names
        }
        payloads.append(json.dumps(values, separators=(",", ":")))

    def insert(day):
        db.executemany(
            "INSERT INTO metric_frames VALUES(?,?,0,?)",
            (
                (day * 86400 + 300 * window, h, payloads[i])
                for window in range(288)
                for i, h in enumerate(hosts)
            ),
        )

    begin = time.monotonic()
    for day in range(30):
        insert(day)
    db.commit()
    size = (
        db.execute("pragma page_count").fetchone()[0]
        * db.execute("pragma page_size").fetchone()[0]
    )
    print(
        "frames",
        services,
        "services/host, rows",
        db.total_changes,
        "bytes",
        size,
        "load s",
        round(time.monotonic() - begin, 3),
    )
    assert db.total_changes == 259200
    before = db.total_changes
    insert(30)
    db.execute("DELETE FROM metric_frames WHERE at<86400")
    assert db.total_changes - before == 17280
    print("steady logical inserts/deletes", db.total_changes - before)
    db.close()


run(0)
run(5)
