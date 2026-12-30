"""Run the Agent with a private Docker loopback interface and synthetic policy."""

import json
import os
import subprocess
import threading
import time

from e2e import prefix, req, root, task, work
from xboard import relay

for arch, cpu in [("aarch64", "arm64"), ("x86_64", "amd64")]:
    binary = root / "target" / (arch + "-unknown-linux-gnu") / "debug/agent"
    policy = work / (arch + ".json")
    policy.write_text(
        json.dumps(
            {
                "hub": "http://127.0.0.1:19818",
                "pollMs": 100,
                "state": "/tmp/state",
                "caps": ["monitor", "discover", "diagnose"],
                "services": {
                    "lab": {"runtime": "local", "name": "lab", "kind": "package"}
                },
            }
        )
    )
    host = prefix + arch
    enrollment = req("/enrollments", {"host": host, "group": prefix})["enrollment"]
    image = os.environ.get("LINUX_IMAGE_" + cpu.upper(), "python:3.12.11-slim-bookworm")
    command = [
        "docker",
        "--context",
        os.environ.get("LAB_CONTEXT", "desktop-linux"),
        "run",
        "--platform",
        "linux/" + cpu,
        "--network",
        "none",
        "--name",
        "hub-agent-" + host,
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--memory=256m",
        "--cpus=1",
        "--pids-limit=80",
        "--tmpfs",
        "/tmp",
        "-e",
        "ENROLLMENT",
        "-v",
        f"{binary}:/agent:ro",
        "-v",
        f"{policy}:/policy:ro",
        "-v",
        f"{root / 'tests/xboard.py'}:/relay.py:ro",
        "-i",
        image,
        "sh",
        "-c",
        "umask 077; mkdir /tmp/state; (sleep 1; timeout 18 /agent /policy >&2) & exec timeout 21 python -u /relay.py --guest",
    ]
    p = subprocess.Popen(
        command,
        env={**os.environ, "ENROLLMENT": enrollment},
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    threading.Thread(target=relay, args=(p.stdout, p.stdin), daemon=True).start()
    for _ in range(35):
        if req("/hosts/" + host)["registered"] or p.poll() is not None:
            break
        time.sleep(0.25)
    try:
        if req("/hosts/" + host)["registered"]:
            response = task(host, "summary")
            data = response["result"]["data"]
            assert data["os"] == "linux" and data["arch"] == arch
            assert (
                task(host, "discover")["result"]["data"]["instances"][0]["id"] == "lab"
            )
            assert task(host, "processes")["result"]["data"]
            network = task(host, "network")["result"]["data"]
            assert "listening" in network and "interfaces" in network
            print("PASS", arch, "registration, summary, discovery")
        else:
            raise AssertionError("no registration " + arch)
    finally:
        p.wait(timeout=25)
        (work / (arch + ".log")).write_bytes(p.stderr.read())
