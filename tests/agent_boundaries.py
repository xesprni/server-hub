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
shim(
    "systemctl",
    """case "$1" in
  --user) case "$*" in
  *MemoryCurrent*) echo 'ActiveState=active'; echo metric >> rootless;;
  *LoadState*) echo loaded;echo loaded >> rootless;;
  *) exit 2;; esac ;;
  list-units) echo '● example.service loaded failed failed';;
  *) exit 2;;
esac
""",
)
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
                    "domain": "user",
                    "quadletFile": str(quad),
                    "kind": "podman",
                    "driver": str(tools / "driver"),
                },
            },
        }
    )
)
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading

values = []


class Receiver(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        points = json.loads(self.rfile.read(int(self.headers["Content-Length"])))[
            "samples"
        ]
        values.extend(v["ok"] for v in points if v["source"] == "svc-quad")
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"interval":2}')


receiver = ThreadingHTTPServer(("127.0.0.1", 0), Receiver)
threading.Thread(target=receiver.serve_forever, daemon=True).start()
cfg = json.loads(conf.read_text())
for field in ("artifact", "upgrade"):
    tmp = json.loads(conf.read_text())
    if field == "artifact":
        tmp["services"]["source"]["artifacts"] = {
            "a" * 64: {"file": str(tree / "future")}
        }
    else:
        tmp["upgrades"] = {"a" * 64: str(tree / "future")}
    blocked = work / (field + ".json")
    blocked.write_text(json.dumps(tmp))
    probe = subprocess.run(
        [root / "target/debug/agent", blocked],
        env={"PATH": os.environ["PATH"]},
        capture_output=True,
        timeout=3,
    )
    assert probe.returncode and b"unsafe artifact mapping" in probe.stderr
cfg.update(serviceMetrics=True, monitor="http://127.0.0.1:" + str(receiver.server_port))
conf.write_text(json.dumps(cfg))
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
    assert "loaded" in (tools / "rootless").read_text() and values and all(values)
    print(
        "PASS user Quadlet LoadState and live metrics --user, overlapping artifact and upgrade blocked"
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
    for n in range(4100):
        (tree / f"hidden{n}.tmp").touch()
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
    receiver.shutdown()
    p.terminate()
    p.wait(timeout=7)
