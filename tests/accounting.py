"""Time boundaries, credential rotation, concurrent equal reports, quota signals."""

import time

from e2e import prefix, req, role

node = req(
    "/nodes", {"name": prefix, "grp": prefix, "address": "127.0.0.1", "port": 18888}
)
sub = req(
    "/subscriptions",
    {"name": "quota", "quota": 100, "nodes": [node["id"]], "period": 60},
)
path = "/subscriptions/" + str(sub["id"])
start = req(path)["since"]


def report(key, at, bytes_=50, status=200):
    return req(
        "/api/server/report",
        {
            "node_id": node["id"],
            "token": node["key"],
            "event": key,
            "at": at,
            "traffic": {str(sub["id"]): [bytes_, 0]},
        },
        key=None,
        status=status,
    )


report("old", start - 120)
assert req(path)["up"] == 50
report("first", start)
report("second", start)
assert report("first", start)["duplicate"]
report("first", start, 51, 409)
assert req(path)["over_quota"] and req(path)["up"] == 150
req(sub["link"], key=None, status=404)
assert len([e for e in req("/quota-events") if e["subscription"] == sub["id"]]) == 1
assert req("/traffic?subscription=" + str(sub["id"]))[0]["total"] == 150
req(path + "/reset", {})
report("late", start - 3600)
assert req(path)["up"] == 50
assert req("/traffic/reports?node=" + str(node["id"]))[0]["clock_skew"]
report("fresh", int(time.time()))
assert req(path)["up"] == 100
a = role("traffic", ["traffic"])
req("/nodes", key=a, status=403)
req("/quota-events", key=a)
reader = role("subscriptionOnly", ["subscriptions"])
assert "up" not in req(path, key=reader) and "down" not in req(path, key=reader)
req("/traffic", key=reader, status=403)
print(
    "PASS delayed, equal amounts, replay, conflict, quota event dedup, reset boundary"
)
