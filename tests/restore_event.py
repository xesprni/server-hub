import os, sys, json
from isolated import run_app


def verify():
    from lab import req, prefix

    if sys.argv[1] == "hub":
        n = req(
            "/nodes",
            {"name": prefix, "grp": prefix, "address": "127.0.0.1", "port": 12345},
        )
        s = req("/subscriptions", {"name": prefix, "nodes": [n["id"]]})
        event = {
            "node_id": n["id"],
            "token": n["key"],
            "event": "restore",
            "traffic": {str(s["id"]): [11, 19]},
        }
        assert not req("/api/server/report", event, None)["duplicate"]
        with open(sys.argv[2], "x") as out:
            json.dump(event, out)
        return
    if not os.path.realpath(sys.argv[2]).startswith(
        os.path.realpath(".local/lab") + "/"
    ):
        raise RuntimeError("invalid fixture path")
    with open(sys.argv[2]) as f:
        event = json.load(f)
    assert req("/api/server/report", event, None)["duplicate"]
    assert (
        req("/traffic?subscription=" + next(iter(event["traffic"])))[0]["total"] == 30
    )
    print("PASS restored event replay 30 bytes unchanged via hub_app")


run_app(sys.argv[1], verify)
