"""Run via service_ci with NODE_BINARY and CLIENT_BINARY, no host mounts."""

import tarfile
import os, threading, json, time, subprocess, secrets, shutil
from pathlib import Path
from tempfile import TemporaryDirectory
from contextlib import ExitStack
from uuid import uuid4
from xboard import relay
from isolated import local_engine
from service_center import fixture, pull
from lab import req
from commerce import write

image = "python:3.12.11-slim-bookworm"
docker = local_engine()
assert os.environ["TEST_SHOP"] == "disposable"


def engine(*args, check=True):
    return subprocess.run(
        docker + list(args), check=check, capture_output=True, timeout=25
    )


echo = """import socketserver
class Echo(socketserver.StreamRequestHandler):
 def handle(self):
  for data in self.rfile: self.wfile.write(data)
socketserver.ThreadingTCPServer(("",19912),Echo).serve_forever()"""
stream = """import socket,sys
s=socket.create_connection(('127.0.0.1',int(sys.argv[1])),3)
s.sendall(b'CONNECT 198.51.100.132:19912 HTTP/1.1\\r\\nHost: 198.51.100.132:19912\\r\\n\\r\\n')
f=s.makefile('rb')
assert b'200' in f.readline()
while f.readline() not in [b'\\r\\n',b'']:pass
while input():
 s.sendall(b'ping\\n')
 assert f.readline()==b'ping\\n'
 print('ok',flush=True)
"""


def run(stack):
    c, uid, sid, other = fixture()
    path = "/services/" + sid + "/"
    n = req("/nodes")[0]
    node_key = req(f"/nodes/{n['id']}/rotate-key", {})["key"]

    def mutate(op, version):
        return c.call(
            path + op,
            dict(expected=version, mode="nodes", confirm=True),
            key=str(uuid4()),
        )

    first = mutate("links/reveal", 1)

    def profile(url, port):
        p = json.loads(pull(url + "?format=singbox"))
        p["inbounds"] = [dict(type="mixed", listen="127.0.0.1", listen_port=port)]
        return json.dumps(p)

    work = Path(stack.enter_context(TemporaryDirectory()))
    for src, dst in [
        (os.environ["NODE_BINARY"], "node"),
        (os.environ["CLIENT_BINARY"], "client"),
        (Path(__file__).with_name("xboard.py"), "relay.py"),
    ]:
        shutil.copyfile(src, work / dst)
        (work / dst).chmod(0o700)
    (work / "node.yml").write_text(
        f"panel:\n  url: http://127.0.0.1:19818\n  token: {node_key}\n  node_id: {n['id']}\nnode:\n  push_interval: 2\n  pull_interval: 2\nlog:\n  level: info\n"
    )
    (work / "first.json").write_text(profile(first["url"], 19910))
    name = "hub-lab-isolated-" + secrets.token_hex(6)
    target = name + "-echo"
    for network_start in range(96, 256, 16):
        if (
            engine(
                "network",
                "create",
                "--internal",
                "--subnet",
                f"203.0.113.{network_start}/28",
                name,
                check=False,
            ).returncode
            == 0
        ):
            break
    else:
        raise RuntimeError("no isolated test subnet")
    address = f"203.0.113.{network_start + 4}"
    (work / "stream.py").write_text(stream.replace("198.51.100.132", address))
    stack.callback(engine, "network", "rm", name)
    engine(
        "run",
        "-d",
        "--network",
        name,
        "--name",
        target,
        "--ip",
        address,
        "--cap-drop=ALL",
        "--read-only",
        image,
        "python",
        "-c",
        echo,
    )
    stack.callback(engine, "rm", "-f", target)
    engine(
        "create",
        "-i",
        "--network",
        name,
        "--name",
        name,
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--tmpfs",
        "/tmp",
        "-e",
        "HUB_REPORT_DIR=/tmp/pending",
        image,
        "sh",
        "-c",
        "cd /tmp; mkdir -m 700 pending; /lab/client run -c /lab/first.json >/dev/null 2>&1 & /lab/node -c /lab/node.yml >/tmp/state 2>&1 & exec timeout 120 python -u /lab/relay.py --guest",
    )
    stack.callback(engine, "rm", "-f", name)

    def publish(objects):
        # Only a copy is transferred. Normalize host ownership without giving
        # the isolated process a capability to override file permissions.
        with subprocess.Popen(
            docker + ["cp", "-", name + ":/"], stdin=subprocess.PIPE
        ) as push:
            with tarfile.open(fileobj=push.stdin, mode="w|") as tar:
                for item in objects:
                    entry = tarfile.TarInfo("lab/" + item.name)
                    entry.size = item.stat().st_size
                    entry.mode = 0o700
                    with item.open("rb") as stream_data:
                        tar.addfile(entry, stream_data)
            push.stdin.close()
            assert push.wait(20) == 0

    publish(list(work.iterdir()))
    proc = subprocess.Popen(
        docker + ["start", "-ai", name],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    threading.Thread(target=relay, args=(proc.stdout, proc.stdin), daemon=True).start()

    def connected(port):
        r = subprocess.run(
            docker + ["exec", "-i", name, "python", "/lab/stream.py", str(port)],
            input=b"probe\n\n",
            capture_output=True,
            timeout=6,
        )
        return r.returncode == 0 and r.stdout == b"ok\n"

    def synced():
        for _ in range(60):
            if c.call(path + "usage")["synced"]:
                return
            time.sleep(0.5)
            if proc.poll() is not None:
                print("early exit", proc.returncode)
                break
        raise AssertionError("credential acknowledgement missing")

    synced()
    assert connected(19910)
    live = subprocess.Popen(
        docker + ["exec", "-i", name, "python", "/lab/stream.py", "19910"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )

    def ping():
        live.stdin.write(b"probe\n")
        live.stdin.flush()
        assert live.stdout.readline() == b"ok\n"

    ping()
    rotate = mutate("links/rotate", 2)
    pull(first["url"], 404)
    ping()
    assert connected(19910)
    start = time.monotonic()
    reset = mutate("credentials/reset", 3)
    assert not reset["synced"]
    pull(rotate["url"], 404)
    synced()
    elapsed = time.monotonic() - start
    live.stdin.write(b"probe\n")
    live.stdin.flush()
    assert live.stdout.readline() == b"" and live.wait(timeout=6) != 0
    assert not connected(19910)
    engine(
        "exec",
        name,
        "python",
        "-c",
        "import socket; socket.create_connection(('127.0.0.1',19910),1)",
    )
    new = work / "next.json"
    new.write_text(profile(reset["url"], 19911))
    publish([new])
    engine("exec", "-d", name, "/lab/client", "run", "-c", "/lab/next.json")
    time.sleep(1)
    assert connected(19911)
    for _ in range(40):
        measured = c.call(path + "usage")
        if int(measured["used"]) > 0:
            break
        time.sleep(0.5)
    assert int(measured["used"]) > 0
    print("PASS real client traffic reached the owned service meter")
    path = "customers/" + uid

    def control(action):
        current = req("/commerce/" + path)["customer"]
        write(path + "/" + action, dict(expected=current["revision"]))

    live = subprocess.Popen(
        docker + ["exec", "-i", name, "python", "/lab/stream.py", "19911"],
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
    )
    ping()
    start = time.monotonic()
    control("freeze")
    pull(reset["url"], 404)
    for _ in range(50):
        if not connected(19911):
            break
        time.sleep(0.25)
    else:
        raise AssertionError("frozen login still active")
    live.stdin.write(b"probe\n")
    live.stdin.flush()
    assert live.wait(timeout=6) != 0 and live.stdout.readline() == b""
    stopped = round(time.monotonic() - start, 2)
    assert not connected(19911)
    control("unfreeze")
    assert pull(reset["url"])
    for _ in range(50):
        if connected(19911):
            break
        time.sleep(0.25)
    else:
        raise AssertionError("valid entitlement not restored")
    print("PASS live freeze cutoff and restore seconds to cutoff", stopped)
    print(
        "PASS real node and client, persistent stream survives token rotation and closes on credential reset, old login fails and new login works, sync seconds",
        round(elapsed, 2),
    )


with ExitStack() as stack:
    run(stack)
