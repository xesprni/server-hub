"""Black-box Agent regression. Run with TRANSFER_SECONDS=5 and SYNC_SECONDS=1."""

import json, os, subprocess, time
from lab import role, agent, req, prefix, work, hub, root, adopt, task

name = prefix + "large"
files = work / "files"
files.mkdir()
(files / "large").write_bytes(bytes(524288))
(files / "small").write_bytes(b"before")
state = work / "state"
policy = work / "file-policy.json"
driver = work / "driver"
marker = work / "observed"
marker.write_text("running")
driver.write_text(
    '#!/bin/sh\n[ "$1" = status ] && cat "$(dirname "$0")/observed" || exit 1\n'
)
driver.chmod(0o700)
policy.write_text(
    json.dumps(
        {
            "state": str(state),
            "hub": hub,
            "caps": ["monitor", "read", "write", "control", "discover"],
            "pollMs": 120,
            "services": {
                "web": {
                    "name": "web",
                    "runtime": "local",
                    "kind": "package",
                    "files": str(files),
                    "allowed": ["large", "small"],
                    "driver": str(driver),
                }
            },
        }
    )
)
token = req("/enrollments", {"host": name, "group": prefix})["enrollment"]


def start():
    return subprocess.Popen(
        [os.getenv("LAB_AGENT", str(root / "target/debug/agent")), policy],
        env={"PATH": os.environ["PATH"], "ENROLLMENT": token},
        stderr=(work / "agent.log").open("ab"),
    )


def stop():
    p.terminate()
    p.wait(timeout=6)


def wait(url):
    for _ in range(40):
        result = req(url)
        if result["state"] not in ("queued", "sent"):
            return result
        time.sleep(0.12)
    raise RuntimeError("receipt did not converge")


p = start()
try:
    for _ in range(35):
        if req("/hosts/" + name)["registered"]:
            break
        time.sleep(0.2)
    assert task(name, "discover")["state"] == "success"
    adopt(name, "web")
    opts = {"host": name, "mode": "read", "service": "web", "path": "small"}
    transfer = req("/transfers", opts)
    assert wait(transfer["url"])["state"] == "success"
    stop()
    secret = json.loads((state / "identity.json").read_text())["secret"]
    other = agent(prefix + "other", prefix, ["monitor"])
    for cancel in (False, True):
        if cancel:
            transfer = req("/transfers", opts)
            p = start()
            assert wait(transfer["url"])["state"] == "success"
            stop()
        path = "/transfers/" + transfer["transfer"]
        chunk = req(path + "/parts/0", {})
        sent = req("/agent/poll", {"protocol": 1}, secret)["task"]
        assert sent["id"] == chunk["id"] and sent["op"] == "file_chunk"
        late = {
            "protocol": 1,
            "id": sent["id"],
            "result": {"ok": True, "data": {"body": "YmVmb3Jl"}},
        }
        req("/agent/result", late, other, status=404)
        if cancel:
            req(path + "/cancel", {})
        else:
            assert 0 < sent["deadline"] - time.time() <= 6
            time.sleep(max(0, sent["deadline"] - time.time() + 0.3))
            req("/agent/poll", {"protocol": 1}, secret)
        before = req(chunk["url"])
        assert before["state"] == ("cancelled" if cancel else "unknown"), before[
            "state"
        ]
        if not cancel:
            # Poll can mark a sent task unknown just before retention removes
            # its transient expiry error. Observe that cleanup before writing
            # the real Agent receipt, then compare the complete response below.
            assert before["expired"]
            if before["result"] is not None:
                assert before["result"] == {"ok": False, "error": "expired"}
                retired = {**before, "result": None}
                for _ in range(40):
                    time.sleep(0.1)
                    current = req(chunk["url"])
                    if current == retired:
                        before = current
                        break
                    assert current == before
                assert before == retired
        record = state / "receipt.json"
        record.write_text(json.dumps(late))
        record.chmod(0o600)
        p = start()
        for _ in range(35):
            if not record.exists():
                break
            time.sleep(0.1)
        if record.exists():
            # Report the actual response when a persisted receipt stalls the control loop.
            req("/agent/result", late, secret)
            raise RuntimeError("receipt still pending")
        assert task(name, "summary")["state"] == "success"
        stop()
        assert req("/agent/result", late, secret)["ok"]
        assert req(chunk["url"]) == before
        print(
            "PASS",
            before["state"],
            "chunk ACK, duplicate ignored, foreign host 404, real Agent summary after restart",
        )
    viewer = role("viewer", ["read"])
    for op, observed, applied in [
        ("start", "stopped", False),
        ("stop", "running", False),
        ("start", "running", True),
        ("stop", "stopped", True),
        ("restart", "stopped", None),
    ]:
        job = req(f"/hosts/{name}/tasks", {"service": "web", "op": op})
        inspect = job["url"] + "/inspect"
        req(inspect, {}, viewer, status=403)
        live = req("/agent/poll", {"protocol": 1}, secret)["task"]
        unknown = {
            "protocol": 1,
            "id": live["id"],
            "result": {"ok": False, "unknown": True},
        }
        req("/agent/result", unknown, secret)
        req(inspect, {}, viewer, status=403)
        if op == "start" and not applied:
            marker.write_text("activating")
            check = req(inspect, {})
            p = start()
            assert wait(check["url"])["state"] == "failed"
            stop()
            assert req(job["url"])["state"] == "unknown"
            req(f"/hosts/{name}/tasks", {"service": "web", "op": "start"}, status=409)
        marker.write_text(observed)
        check = req(inspect, {})
        p = start()
        assert wait(check["url"])["state"] == "success"
        stop()
        done = req(job["url"])
        assert (
            done["state"] == "resolved"
            and done["result"]["observed"] == observed
            and done["result"]["applied"] == applied
        )
        req("/agent/result", {**unknown, "result": {"ok": True}}, secret)
        assert req(job["url"])["result"] == done["result"]
    print(
        "PASS real Agent observed applied and ineffective start/stop, ambiguous status retained lock, restart effect unproven, stale ACK fenced, reader consistently denied"
    )
finally:
    if p.poll() is None:
        stop()
