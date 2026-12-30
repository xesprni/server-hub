"""Replay, operator separation, host moves and stale adoption tests."""

import concurrent.futures

from e2e import agent, prefix, req, role

host = prefix + "idempotent"
key = agent(host, prefix, ["monitor", "write", "discover"])
op = role("ops", ["hosts", "monitor", "write", "discover"])
path = "/hosts/" + host + "/tasks"


def replay(_):
    return req(
        path, {"op": "summary"}, key=op, headers={"Idempotency-Key": "same-request"}
    )


with concurrent.futures.ThreadPoolExecutor(max_workers=8) as pool:
    assert len({x["id"] for x in pool.map(replay, range(16))}) == 1
req(
    path,
    {"op": "discover"},
    key=op,
    headers={"Idempotency-Key": "same-request"},
    status=409,
)
req("/hosts/" + host + "/group", {"group": "other"}, key=op, method="PUT", status=403)
req("/hosts/" + host + "/group", {"group": "other"}, method="PUT")
req("/hosts/" + host, key=op, status=403)
assert "task" not in req("/agent/poll", {"protocol": 1}, key)
assert not any(row["group"] == "other" for row in req("/host-groups", key=op))
req("/hosts/" + host + "/group", {"group": prefix}, method="PUT")
req("/roles", {"name": prefix + "ops", "groups": [prefix], "permissions": ["hosts"]})
req(
    path,
    {"op": "summary"},
    key=op,
    headers={"Idempotency-Key": "same-request"},
    status=403,
)
print(
    "PASS 16 concurrent retries, one task, conflict, changed grants, queued group move"
)
