"""SQLite proxy for local D1 capacity, no network or disk writes."""

import json
import sqlite3
import time
from pathlib import Path

db = sqlite3.connect(":memory:")
db.executescript(
    (Path(__file__).resolve().parents[1] / "monitor-worker" / "schema.sql").read_text()
)


def batch(day):
    for window in range(288):
        at = 86400 * day + 300 * window
        for i in range(60):
            host = f"agent-{i % 30:02}"
            source = "host" if i < 30 else f"site-{i % 10}"
            detail = (
                {
                    "memory": 8589934592,
                    "ram": 1234567890,
                    "disk": [
                        {
                            "size": 123456789012,
                            "free": 4567890123,
                            "read": 12345,
                            "written": 67890,
                        }
                    ],
                    "rx": 1024.1,
                    "tx": 502.2,
                    "load": 1.2,
                    "gpu": "unavailable",
                    "connections": 320,
                    "processes": 90,
                }
                if i < 30
                else {}
            )
            yield (
                host,
                source,
                at,
                5,
                123.12,
                50.25,
                524288 if i < 30 else 0,
                0,
                json.dumps(detail),
            )


start = time.perf_counter()
for i in range(30):
    db.executemany("insert into metric_5m values (?,?,?,?,?,?,?,?,?)", batch(i))
db.commit()
print(
    "30 days",
    db.execute("select count(*) from metric_5m").fetchone()[0],
    "rows",
    round(time.perf_counter() - start, 3),
    "s",
)
try:
    print(
        "table/index",
        db.execute(
            "select name,sum(pgsize) from dbstat where name like '%metric%' group by name"
        ).fetchall(),
    )
except sqlite3.OperationalError:
    print(
        "pages",
        db.execute("pragma page_count").fetchone(),
        db.execute("pragma page_size").fetchone(),
    )
before = db.total_changes
start = time.perf_counter()
db.executemany("insert into metric_5m values (?,?,?,?,?,?,?,?,?)", batch(30))
db.execute("delete from metric_5m where at<86400")
db.commit()
print(
    "rolling changes",
    db.total_changes - before,
    "time",
    round(time.perf_counter() - start, 3),
    "s",
)
assert db.total_changes - before == 34560
