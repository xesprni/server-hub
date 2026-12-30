"""Synthetic discovery adapters. Never enumerate the user's engine or installed services."""

import os, subprocess, time, json
from lab import prefix, hub, req, root, work, task, adopt

tools = work / "bin"
tools.mkdir()
files = work / "files"
files.mkdir()
tree = files / "reports"
tree.mkdir()
outside = work / "outside.txt"
outside.write_bytes(b"out")


def shim(name, body):
    p = tools / name
    p.write_text('#!/bin/sh\nset -eu\ncd "$(dirname "$0")"\n' + body)
    p.chmod(0o700)


shim(
    "docker",
    'echo scan >> runs; if test -f bad; then echo broken;else echo \'[{"Name":"legacy","Status":"running"}]\';fi\n',
)
shim("systemctl", 'echo "● example.service loaded failed failed"\n')
shim("podman", 'echo "systemd-example|||example.service|Exited|local"\n')
shim(
    "ss",
    'i=0;while test "$i" -lt 2100;do echo "tcp LISTEN 0 128 127.0.0.1:8316 0.0.0.0:*";i=$((i+1));done\n',
)
(tools / "netstat").symlink_to("ss")
shim("driver", 'if test "$1" = describe;then echo build;else echo previous;fi\n')
quad = work / "example.container"
quad.write_text(
    "[Container]\nImage=localhost/test:active\nContainerName=systemd-example\n"
)
conf = work / "agent.json"
conf.write_text(
    json.dumps(
        {
            "hub": hub,
            "state": str(work / "state"),
            "caps": ["monitor", "read", "write", "discover", "diagnose"],
            "pollMs": 100,
            "engines": ["systemd", "compose", "podman", "compose", "systemd"],
            "services": {
                "web": {
                    "name": "web",
                    "runtime": "local",
                    "files": str(files),
                    "allowed": [],
                    "fileTrees": [
                        {"root": "reports", "extensions": ["txt"], "depth": 2}
                    ],
                },
                "source": {
                    "name": "source",
                    "runtime": "compose",
                    "driver": str(tools / "driver"),
                },
                "quad": {
                    "name": "example.service",
                    "runtime": "quadlet",
                    "quadletFile": str(quad),
                    "kind": "podman",
                    "driver": str(tools / "driver"),
                },
            },
        }
    )
)
e = req("/enrollments", {"host": prefix, "group": prefix})["enrollment"]
p = subprocess.Popen(
    [root / "target/debug/agent", conf],
    env={"PATH": str(tools) + ":" + os.environ["PATH"], "ENROLLMENT": e},
)
try:
    for _ in range(60):
        if req("/hosts/" + prefix)["registered"]:
            break
        time.sleep(0.1)
    first = task(prefix, "discover")["result"]["data"]
    records = {i["id"]: i for i in first["instances"]}
    assert (tools / "runs").read_text().count("scan") == 1
    assert not records["source"]["ready"] and "build" in records["source"]["blocked"]
    assert (
        records["quad"]["definition"]["unit"] == "example.service"
        and "example.service" not in records
    )
    assert len(task(prefix, "network")["result"]["data"]["listening"]) == 512
    adopt(prefix, "web")

    def op(action, path="", **fields):
        args = {"path": path} if path else {}
        return task(prefix, action, {**args, **fields}, "web")["result"]

    assert "reports/" in op("list")["data"]
    (tree / "child").mkdir()
    (tree / "a.txt").write_text("hello")
    (tree / "b.key").write_text("ignored")
    (tree / "child" / "b.txt").write_text("one")
    (tree / "link.txt").symlink_to(outside)
    os.link(outside, tree / "hard.txt")
    assert op("list", "reports")["data"] == ["reports/a.txt", "reports/child/"]
    assert op("list", "reports/child")["data"] == ["reports/child/b.txt"]
    assert op("write", "reports/live.txt", version="", body="b2s=")["ok"]
    assert (tree / "live.txt").read_text() == "ok"
    for n in [
        "reports/link.txt",
        "reports/b.key",
        "reports/hard.txt",
        "another/a.txt",
        "reports/child/other/a.txt",
    ]:
        assert not op("read", n)["ok"]
    (tools / "bad").touch()
    second = task(prefix, "discover")["result"]["data"]
    assert second["engines"]["compose"] != "ready"
    assert (
        next(i for i in req("/hosts/" + prefix + "/instances") if i["id"] == "legacy")[
            "info"
        ]["status"]
        == "running"
    )
    print(
        "PASS dynamic tree + suffix and hardlink/symlink restrictions, deduped engine, Compose parse failure preserves inventory, source-build blocked, Quadlet linked, >64 KiB ss"
    )
finally:
    p.terminate()
    p.wait(timeout=7)
