"""Canary and failure recovery with two actual locally built binaries."""

import hashlib
import json
import os
import shutil
import subprocess
import sys
import time
from pathlib import Path

from e2e import adopt, hub, prefix, req, root, task, work

print(work)
old = Path(sys.argv[1]).resolve()
candidate = root / "target/debug/agent"
version = subprocess.check_output([candidate, "--version"], text=True).strip()
assert subprocess.check_output([old, "--version"], text=True).strip() != version
bad = work / "broken"
bad.write_text(
    '#!/bin/sh\nif test "$1" = --version; then echo broken; exit 0; fi\nexit 1\n'
)
bad.chmod(0o700)


def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


procs = []
keys = []
hosts = [prefix + suffix for suffix in ["a", "b"]]


def wait(predicate, timeout=40):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if predicate():
            return
        time.sleep(0.35)
    raise RuntimeError("Timed out waiting for rollout")


def rollout(bin, version):
    result = req("/upgrades", {"version": version, "digest": sha(bin), "hosts": hosts})

    def current():
        return next(row for row in req("/upgrades") if row["id"] == result["id"])

    wait(lambda: current()["state"] != "running")
    return current()


try:
    for host in hosts:
        base = work / host
        state = base / "state"
        state.mkdir(mode=0o700, parents=True)
        shutil.copy2(old, base / "agent")
        policy = {
            "hub": hub,
            "state": str(state),
            "pollMs": 180,
            "monitor": os.environ["MONITOR_URL"],
            "caps": ["monitor", "upgrade", "discover"],
            "services": {"lab": {"runtime": "local", "name": "lab", "kind": "package"}},
            "upgrades": {sha(candidate): str(candidate), sha(bad): str(bad)},
        }
        (base / "policy.json").write_text(json.dumps(policy))
        enroll = req("/enrollments", {"host": host, "group": prefix})["enrollment"]
        proc = subprocess.Popen(
            [root / "deploy/supervise.sh"],
            env={
                "PATH": os.environ["PATH"],
                "STATE": str(state),
                "PREFIX": str(base),
                "ENROLLMENT": enroll,
                "UPGRADE_WAIT": "14",
            },
            stderr=(base / "log").open("w"),
        )
        procs.append(proc)
        wait(lambda host=host: req("/hosts/" + host)["registered"])
        keys.append(sha(state / "identity.json"))
        assert task(host, "discover")["result"]["ok"]
        adopt(host, "lab")
    wait(lambda: all(req("/alert-rules?host=" + h)["synced"] for h in hosts))
    failed = rollout(bad, "broken")
    assert (
        failed["state"] == "failed"
        and len(failed["results"]) == 1
        and failed["results"][0]["host"] == hosts[0]
    )
    assert (work / hosts[0] / "state/upgrade-failures").is_file()
    print("PASS failed first binary restored, second host not touched")
    done = rollout(candidate, version)
    assert done["state"] == "success" and [r["host"] for r in done["results"]] == hosts
    for i, h in enumerate(hosts):
        st = work / h / "state"
        assert (
            sha(st / "identity.json") == keys[i]
            and (st / "monitor-online").read_text() == version
        )
        assert req("/hosts/" + h)["caps"] == ["monitor", "upgrade", "discover"]
        assert req("/hosts/" + h + "/instances")[0]["adopted"]
        assert task(h, "summary")["result"]["ok"]
    print(
        "PASS two-host rollout",
        version,
        "identity, dual connection, local caps and service adoption preserved",
    )
finally:
    for proc in procs:
        proc.terminate()
        proc.wait(timeout=10)
