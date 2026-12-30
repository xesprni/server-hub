"""Black-box Agent regression. Run with MAX_FILE_BYTES=262144 and TASK_SECONDS=3."""

import json, os, subprocess, time
from lab import req, prefix, work, hub, root, adopt, task

name = prefix + "large"
files = work / "files"
files.mkdir()
(files / "large").write_bytes(bytes(524288))
(files / "small").write_bytes(b"before")
state = work / "state"
policy = work / "file-policy.json"
driver = work / "driver"
driver.write_text('#!/bin/sh\n[ "$1" = status ] && echo running || exit 1\n')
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
    transfer = req(
        "/transfers", {"host": name, "mode": "read", "path": "large", "service": "web"}
    )
    result = wait(transfer["url"])
    assert result["state"] == "failed" and result["result"]["error"]
    assert task(name, "summary")["state"] == "success"
    assert not (state / "receipt.json").exists()
    print("PASS real 512 KiB read above 256 KiB fails once; later summary succeeds")
    if "LAB_AGENT" not in os.environ:
        stop()
        secret = json.loads((state / "identity.json").read_text())["secret"]
        for operation in ("write", "restart"):
            args = (
                {"path": "small", "version": "", "body": "YQ=="}
                if operation == "write"
                else {}
            )
            if operation == "write":
                import hashlib

                args["version"] = hashlib.sha256(b"before").hexdigest()
            r = req(
                "/hosts/" + name + "/tasks",
                {"op": operation, "service": "web", "args": args},
            )
            sent = req("/agent/poll", {"protocol": 1}, secret)["task"]
            assert sent["id"] == r["id"]
            time.sleep(4)
            req("/agent/poll", {"protocol": 1}, secret)
            assert req(r["url"])["state"] == "unknown"
            if operation == "write":
                (files / "small").write_bytes(b"a")
            c = req(r["url"] + "/inspect", {})
            p = start()
            assert wait(c["url"])["state"] == "success"
            assert req(r["url"])["state"] == "resolved"
            assert (files / "small").read_bytes() == b"a"
            stop()
        print(
            "PASS real read-only Agent evidence after sent timeout for write and restart"
        )
finally:
    if p.poll() is None:
        stop()
