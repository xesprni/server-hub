"""Exercise the real pinned node and Rust Agent inside one networkless Linux sandbox.
The private systemctl fixture controls only the sandbox child process.
"""

from lab import root, req, task, adopt, prefix, work
from xboard import relay
import subprocess, sys, os, time, threading, json, hashlib, shutil
from pathlib import Path

binary = Path(sys.argv[1]).resolve()
assert binary.is_file() and str(binary).startswith(str(root / ".local") + "/")
docker = ["docker", "--context", os.environ.get("LAB_CONTEXT", "desktop-linux")]
assert (
    subprocess.check_output(
        docker + ["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"],
        text=True,
    )
    .strip()
    .startswith("unix://")
)
print(work)
art = work / "artifacts"
art.mkdir()
good = hashlib.sha256(binary.read_bytes()).hexdigest()
shutil.copy2(binary, art / good)
fault = b"#!/bin/sh\nexit 23\n"
bad = hashlib.sha256(fault).hexdigest()
(art / bad).write_bytes(fault)
shutil.copy2(root / "deploy/driver.sh", work / "driver.sh")
(work / "service.conf").write_text("RUNTIME=systemd\nBASE=/lab\nNAME=managed-fixture\n")
controller = work / "systemctl"
controller.write_text("""#!/usr/bin/env python3
from pathlib import Path
import os,signal,sys,time,subprocess
pid=Path("/lab/child")
def live():
 if not pid.exists():return False
 stat=Path("/proc")/pid.read_text()/"stat"
 return stat.exists() and stat.read_text().split()[2]!='Z'
if sys.argv[1]=="is-active":sys.exit(0 if live() else 1)
if live():
 os.kill(int(pid.read_text()),signal.SIGTERM)
 for _ in range(50):
  if not live():break
  time.sleep(.1)
 if live():sys.exit(2)
if sys.argv[1]=="restart":
 with open("/lab/node.log","ab") as log:
  child=subprocess.Popen(["/lab/program","-c","/lab/panel.yml"],start_new_session=True,stdin=subprocess.DEVNULL,stdout=log,stderr=log,cwd="/lab",env={"PATH":os.environ["PATH"],"HUB_REPORT_DIR":"/lab/pending"})
  pid.write_text(str(child.pid))
""")
controller.chmod(0o700)
k = req("/enrollments", {"host": prefix, "group": prefix})["enrollment"]
args = {
    "hub": "http://127.0.0.1:19818",
    "state": "/lab/state",
    "pollMs": 150,
    "caps": ["discover", "deploy"],
    "services": {
        "node": {
            "name": "managed-fixture",
            "runtime": "local",
            "kind": "package",
            "driver": "/lab/driver.sh",
            "recoverable": True,
            "tcp": "127.0.0.1:19909",
            "artifacts": {
                s: {"config": "trusted", "file": "/lab/artifacts/" + s}
                for s in (good, bad)
            },
        }
    },
}
(work / "policy").write_text(json.dumps(args))
name = "hub-native-node-" + prefix
command = docker + [
    "run",
    "--name",
    name,
    "--init",
    "--network",
    "none",
    "--read-only",
    "--tmpfs",
    "/tmp:exec",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "--memory=512m",
    "--cpus=2",
    "--pids-limit=128",
    "-v",
    f"{work}:/lab",
    "-v",
    f"{root / 'target/aarch64-unknown-linux-gnu/debug/agent'}:/agent:ro",
    "-v",
    f"{root / 'tests/xboard.py'}:/relay.py:ro",
    "-e",
    "ENROLLMENT",
    "-i",
    "python:3.12.11-slim-bookworm",
    "sh",
    "-c",
    "export PATH=/lab:$PATH; (sleep .7; exec /agent /lab/policy >&2) & exec timeout 110 python3 -u /relay.py --guest",
]
proc = subprocess.Popen(
    command,
    env={"PATH": os.environ["PATH"], "ENROLLMENT": k},
    stdin=subprocess.PIPE,
    stdout=subprocess.PIPE,
    stderr=(work / "runner.log").open("wb"),
)
threading.Thread(target=relay, args=(proc.stdout, proc.stdin), daemon=True).start()


def wait(fn, seconds=18):
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        if fn():
            return
        time.sleep(0.2)
    raise RuntimeError("waiting for managed node")


try:
    wait(lambda: req("/hosts/" + prefix)["registered"])
    assert task(prefix, "discover")["result"]["ok"]
    adopt(prefix, "node")
    n = req(
        "/nodes",
        {
            "name": prefix,
            "grp": prefix,
            "address": "127.0.0.1",
            "port": 19909,
            "host": prefix,
            "service": "node",
        },
    )
    sub = req("/subscriptions", {"name": prefix, "nodes": [n["id"]]})
    req(sub["link"], key=None, status=404)
    config_url = "/api/server/config?node_id=" + str(n["id"]) + "&token=" + n["key"]
    assert req(config_url, key=None)["listen_ip"] == "127.0.0.1"
    (work / "panel.yml").write_text(
        "panel:\n  url: http://127.0.0.1:19818\n  token: "
        + n["key"]
        + "\n  node_id: "
        + str(n["id"])
        + "\nnode:\n  push_interval: 2\n  pull_interval: 2\nlog:\n  level: info\n"
    )
    scope = {"service": "node", "environment": prefix}
    req(
        "/release-policies",
        {
            **scope,
            "hosts": [prefix],
            "mode": "manual",
            "strategy": "pause",
            "grace": 2,
            "timeout": 6,
        },
        method="PUT",
    )

    def launch(digest):
        art = req(
            "/artifacts",
            {
                **scope,
                "event": prefix + digest,
                "version": digest,
                "digest": digest,
                "config": "trusted",
                "kind": "package",
                "os": "linux",
                "arch": "aarch64",
                "compatible": True,
            },
        )
        action = "/nodes/" + str(n["id"]) + "/deploy"
        body = {"artifact": art["artifact"]}
        assert req(action + "-preview", body)["targets"][0]["nodes"] == [prefix]
        url = "/releases/" + str(req(action, body)["id"])
        wait(lambda: req(url)["state"] != "running", 40)
        return url, req(url)

    url, installed = launch(good)
    assert installed["state"] == "success", installed["state"]
    fresh = 0

    def active():
        item = next(x for x in req("/nodes") if x["id"] == n["id"])
        return (
            item["ready"]
            and item["kernel_running"]
            and item["ack_at"] >= fresh
            and n["id"] not in req("/subscriptions/" + str(sub["id"]))["pending"]
        )

    wait(active)
    assert req(sub["link"], key=None, raw=True)
    assert req(config_url, key=None)["listen_ip"] == "0.0.0.0"
    print(
        "PASS managed real node installed, TCP healthy, real kernel ACK and subscription gate open"
    )
    url, failed = launch(bad)
    assert failed["state"] == "paused" and failed["history"][-1]["rollback"]
    assert hashlib.sha256((work / "program").read_bytes()).hexdigest() == good
    fresh = int(time.time()) + 1
    wait(active)
    req(url + "/decisions", {"action": "abort"})
    assert req(sub["link"], key=None, raw=True)
    print(
        "PASS failed update rolled back to identical Xboard binary and service reconnected"
    )
finally:
    if proc.poll() is None:
        subprocess.run(
            docker + ["stop", "-t", "3", name], check=True, stdout=subprocess.DEVNULL
        )
    proc.wait(timeout=10)
