"""Put only our generated subscription near its next boundary. Time advances naturally."""

import hashlib, time, subprocess
from isolated import local_pg
from lab import req, prefix, Request, urlopen, hub

docker, _ = local_pg()
n = req(
    "/nodes", {"name": prefix, "address": "127.0.0.1", "grp": prefix, "port": 30281}
)
s = req(
    "/subscriptions", {"name": prefix, "nodes": [n["id"]], "period": 60, "quota": 50}
)
p = "/subscriptions/" + str(s["id"])
auth = {"node_id": n["id"], "token": n["key"]}
at = int(time.time())
statement = (
    f"UPDATE subscriptions SET since={at - 55} WHERE id={s['id']} AND name='{prefix}'"
)
subprocess.run(
    docker + ["psql", "-U", "postgres", "-d", "hub", "-c", statement], check=True
)
with urlopen(Request(hub + s["link"] + "?group=" + prefix)) as r:
    assert "total=50" in r.headers["subscription-userinfo"]
req(s["link"] + "?group=excluded", status=404)


def record(**event):
    return req(
        "/api/server/report",
        {**auth, "traffic": {str(s["id"]): [20, 30]}, **event},
        key=None,
    )


assert record(event="early", at=at + 20)["duplicate"] == False
assert req(p)["over_quota"]
time.sleep(max(0, at + 6 - time.time()))
assert req(p)["up"] == 0 and req(p)["active"]
assert record(event="early", at=at + 20)["duplicate"] and req(p)["down"] == 0
assert record(at=at - 20)["unkeyed"]
assert req(p)["over_quota"]
reports = req("/traffic/reports?node=" + str(n["id"]))
assert (
    len(reports) == 2
    and reports[0]["unkeyed"]
    and all("digest" not in r for r in reports)
)
assert (
    req("/traffic/reports?node=" + str(n["id"]) + "&before=" + str(reports[0]["id"]))
    == reports[1:]
)
assert len([r for r in req("/quota-events") if r["subscription"] == s["id"]]) == 2
req(p + "/reset", {})
req(p + "/rotate-credential", {})
assert n["id"] in req(p)["pending"]
req(
    "/api/server/report",
    {**auth, "metrics": {"hub_users": [s["id"]], "kernel_status": True}},
    None,
)
# A node id alone cannot confirm the rotated credential. Match the adapter's
# receipt for the current user projection, retaining the original ACK gate.
assert n["id"] in req(p)["pending"]
users = req(f"/api/server/user?node_id={n['id']}&token={n['key']}", key=None)["users"]
credential = next(u["uuid"] for u in users if u["id"] == s["id"])
proof = hashlib.sha256(f"hub-applied:{s['id']}:{credential}".encode()).hexdigest()
req(
    "/api/server/report",
    {
        **auth,
        "metrics": {
            "hub_users": [s["id"]],
            "kernel_status": True,
            "hub_proofs": {str(s["id"]): proof},
        },
    },
    None,
)
assert n["id"] not in req(p)["pending"]
req(p, {"expires": int(time.time()) + 2}, method="PATCH")
req(s["link"], key=None, raw=True)
time.sleep(2.5)
req(s["link"], key=None, status=404)
print(
    "PASS real minute-period boundary, fast and slow clocks, replay, unkeyed history cursor, 2 quota events, group and userinfo, ACK and timed expiry"
)
