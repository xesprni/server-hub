"""Build real disposable local binaries. No system manager or installed unit."""

import hashlib
import json
import os
import shutil
import socket
import subprocess
import threading
import time
from urllib.request import urlopen

from e2e import adopt, hub, prefix, req, role, root, task, work

print(work)
state = work / "state"
state.mkdir(mode=0o700)
art = work / "artifacts"
art.mkdir()
conf = work / "configs"
conf.mkdir()


def port():
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


portnum = port()
url = f"http://127.0.0.1:{portnum}/health"
src = work / "lab.c"
src.write_text("""
#include <arpa/inet.h>
#include <unistd.h>
#include <string.h>
#include <stdio.h>
int main(void){
 int s=socket(AF_INET,SOCK_STREAM,0),yes=1;
 struct sockaddr_in a={0};a.sin_family=AF_INET;a.sin_addr.s_addr=htonl(INADDR_LOOPBACK);a.sin_port=htons(PORT);
 setsockopt(s,SOL_SOCKET,SO_REUSEADDR,&yes,sizeof yes);
 if(bind(s,(void*)&a,sizeof a)||listen(s,8))return 2;
 for(;;){int c=accept(s,0,0);if(c<0)return 3;char b[512];read(c,b,sizeof b);dprintf(c,"HTTP/1.0 %d test\\r\\nContent-Length: 1\\r\\n\\r\\n%d",VERSION==3?503:200,VERSION);close(c);}
}
""")
digests = {}
for v in [1, 2, 3]:
    p = work / f"bin{v}"
    subprocess.run(
        ["cc", f"-DVERSION={v}", f"-DPORT={portnum}", src, "-o", p], check=True
    )
    d = hashlib.sha256(p.read_bytes()).hexdigest()
    digests[v] = d
    shutil.copy(p, art / d)
    (conf / ("cfg" + str(v))).write_text(str(v))
controller = work / "control"
controller.write_text("""#!/usr/bin/env python3
import socket,sys
s=socket.socket(socket.AF_UNIX)
s.connect("./manager")
s.sendall(sys.argv[1].encode())
sys.exit(int(s.recv(10)))
""")
controller.chmod(0o700)
manager = socket.socket(socket.AF_UNIX)
manager.bind(str(work / "manager"))
manager.listen()
children = []


def serve():
    while True:
        conn, _ = manager.accept()
        op = conn.recv(32)
        active = children and children[-1].poll() is None
        if op in [b"stop", b"restart"] and active:
            children[-1].terminate()
            children[-1].wait()
        if op == b"restart":
            children.append(subprocess.Popen([work / "program"]))
        conn.sendall(b"1" if op == b"status" and not active else b"0")
        conn.close()


threading.Thread(target=serve, daemon=True).start()
driver = work / "driver.sh"
shutil.copy2(root / "deploy/driver.sh", driver)
shim = work / "systemctl"
shim.write_text(
    '#!/bin/sh\ncase "$1" in is-active) exec ./control status ;; *) exec ./control "$1" ;; esac\n'
)
shim.chmod(0o700)
(work / "service.conf").write_text(
    f'BASE="{work}"\nNAME=demo\nRUNTIME=systemd\nCONFIGURED=yes\n'
)
approved = {
    d: {"config": "cfg" + str(v), "file": str(art / d)} for v, d in digests.items()
}
service = {
    "name": "demo",
    "runtime": "local",
    "kind": "package",
    "driver": str(driver),
    "recoverable": True,
    "artifacts": approved,
    "http": url,
}
policy = work / "policy.json"
policy.write_text(
    json.dumps(
        {
            "hub": hub,
            "state": str(state),
            "pollMs": 100,
            "caps": ["monitor", "deploy", "discover"],
            "services": {"demo": service},
        }
    )
)
name = prefix + "native"
enr = req("/enrollments", {"host": name, "group": prefix})["enrollment"]


def start():
    return subprocess.Popen(
        [root / "target/debug/agent", policy],
        env={"PATH": str(work) + os.pathsep + os.environ["PATH"], "ENROLLMENT": enr},
    )


agent = start()


def release(v, fail=False, crash=False):
    global agent
    r = req(
        "/artifacts",
        {
            "service": "demo",
            "environment": prefix,
            "kind": "package",
            "version": str(v),
            "config": "cfg" + str(v),
            "digest": digests[v],
            "os": h["os"],
            "arch": h["arch"],
            "event": prefix + str(time.monotonic_ns()),
            "compatible": True,
        },
    )
    args = {"artifact": r["artifact"]}
    deploy_url = "/nodes/" + str(node["id"]) + "/deploy"
    req(deploy_url, args, key=operator, status=403)
    preview = req(deploy_url + "-preview", args)
    assert preview["targets"][0]["nodes"] == [node_name]
    path = "/releases/" + str(req(deploy_url, args)["id"])
    if crash:
        for _ in range(150):
            if (work / "current").exists() and (
                work / "current"
            ).read_text().strip() == digests[v]:
                break
            time.sleep(0.04)
        agent.kill()
        agent.wait()
        assert req(path)["state"] == "running"
        agent = start()
    for _ in range(140):
        r = req(path)
        if r["state"] != "running":
            break
        time.sleep(0.12)
    assert r["state"] == ("paused" if fail else "success"), (r["state"], r["history"])
    if crash:
        assert r["history"][-1]["reconciled"]
    if fail:
        assert (
            r["history"][0]["error"] == "health check failed"
            and r["history"][-1]["rollback"]
        )
        req(path + "/decisions", {"action": "abort"})


try:
    for _ in range(60):
        h = req("/hosts/" + name)
        if h["registered"]:
            break
        time.sleep(0.1)
    assert task(name, "discover")["result"]["ok"]
    adopt(name, "demo")
    node_name = prefix + "linked"
    node = req(
        "/nodes",
        {
            "name": node_name,
            "address": "127.0.0.1",
            "port": portnum,
            "grp": prefix,
            "host": name,
            "service": "demo",
        },
    )
    operator = role("nodes", ["nodes"])
    assert not any(n["id"] == node["id"] for n in req("/nodes", key=operator))
    sub = req("/subscriptions", {"name": "activation", "nodes": [node["id"]]})
    req(sub["link"], key=None, status=404)
    req(
        "/release-policies",
        {
            "service": "demo",
            "hosts": [name],
            "environment": prefix,
            "mode": "manual",
            "strategy": "pause",
            "grace": 1,
            "timeout": 2,
        },
        method="PUT",
    )
    release(3, fail=True)
    assert not (work / "program").exists() and not (work / "runtime.conf").exists()
    release(1)
    assert urlopen(url).read() == b"1"
    req(sub["link"], key=None, status=404)
    req(
        "/api/server/report",
        {
            "node_id": node["id"],
            "token": node["key"],
            "metrics": {"hub_users": [], "kernel_status": True},
        },
        key=None,
    )
    assert req(sub["link"], key=None, raw=True)
    print("PASS linked node restricted deployment, health and communication gate")
    release(2, crash=True)
    assert urlopen(url).read() == b"2" and len(children) == 3
    release(3, fail=True)
    assert urlopen(url).read() == b"2" and (work / "runtime.conf").read_text() == "2"
    assert req(sub["link"], key=None, raw=True)
    print(
        "PASS native cold failure cleanup, fresh install, switch interruption, no repeat, HTTP 503, binary + config rollback"
    )
finally:
    agent.terminate()
    agent.wait()
    for p in children:
        if p.poll() is None:
            p.terminate()
            p.wait()
