"""Real node/consumer integration. The stdio tunnel only carries TCP bytes.
No URL or protocol transformation is performed in the test harness.
"""

import pathlib
import socket
import subprocess
import sys
import threading
import time
from base64 import b64decode, b64encode


def relay(reader, writer, client=False, down=None):
    connections = {}
    mutex = threading.Lock()

    def packet(index, data):
        with mutex:
            writer.write(str(index).encode() + b" " + b64encode(data) + b"\n")
            writer.flush()

    def send(index, sock):

        try:
            while data := sock.recv(65536):
                packet(index, data)
        except OSError:
            pass
        finally:
            try:
                packet(index, b"")
            except (BrokenPipeError, ValueError):
                pass

    def start(index, sock):
        connections[index] = sock
        threading.Thread(target=send, args=(index, sock), daemon=True).start()

    def accept():
        with socket.create_server(("127.0.0.1", 19818)) as s:
            i = 0
            while True:
                sock, _ = s.accept()
                i += 1
                start(i, sock)

    def interrupt():
        while not reader.closed:
            if down.wait(0.1):
                for sock in list(connections.values()):
                    try:
                        sock.shutdown(socket.SHUT_RDWR)
                    except OSError:
                        pass
                time.sleep(0.1)

    if down:
        threading.Thread(target=interrupt, daemon=True).start()
    if client:
        threading.Thread(target=accept, daemon=True).start()
    for line in reader:
        i, payload = line.rstrip(b"\n").split(b" ", 1)
        i = int(i)
        if not payload:
            if i in connections:
                sock = connections.pop(i)
                try:
                    sock.shutdown(socket.SHUT_RDWR)
                except OSError:
                    pass
                sock.close()
            continue
        if down and down.is_set():
            packet(i, b"")
            continue
        if i not in connections and not client:
            from e2e import hub

            start(
                i, socket.create_connection(("127.0.0.1", int(hub.rsplit(":", 1)[1])))
            )
        if i in connections:
            try:
                connections[i].sendall(b64decode(payload))
            except OSError:
                pass


def exercise(mode, binary, kernel):
    import os

    from e2e import prefix, req, work

    network = os.environ["XB_TEST_NETWORK"]
    assert network.startswith("hub-lab-isolated-")
    assert (
        subprocess.check_output(
            [
                "docker",
                "--context",
                os.environ.get("LAB_CONTEXT", "desktop-linux"),
                "network",
                "inspect",
                "--format",
                "{{.Internal}}",
                network,
            ]
        ).strip()
        == b"true"
    )
    machine = req("/machines", {})
    n = req(
        "/nodes",
        {
            "name": prefix + mode,
            "address": "127.0.0.1",
            "port": 19909,
            "grp": prefix + mode,
            "machine": machine["id"],
        },
    )
    sub = req("/subscriptions", {"name": "Local", "groups": [prefix + mode]})
    path = "/subscriptions/" + str(sub["id"])
    cfg = work / (mode + ".yml")
    auth = (
        ("  token: " + n["key"] + "\n  node_id: " + str(n["id"]) + "\n")
        if mode == "single"
        else (
            "machine:\n  token: "
            + machine["key"]
            + "\n  machine_id: "
            + str(machine["id"])
            + "\n"
        )
    )
    cfg.write_text(
        "panel:\n  url: http://127.0.0.1:19818\n"
        + auth
        + "node:\n  push_interval: 2\n  pull_interval: 2\nlog:\n  level: info\n"
    )
    import json

    profile = json.loads(req(sub["link"] + "?format=singbox", key=None, raw=True))
    profile["inbounds"] = [
        {"type": "mixed", "listen": "127.0.0.1", "listen_port": 19910}
    ]
    client = work / (mode + ".json")
    client.write_text(json.dumps(profile))
    pending = work / ("pending-" + mode)
    pending.mkdir(mode=0o700)
    name = "hub-xb-" + prefix + mode
    docker = ["docker", "--context", os.environ.get("LAB_CONTEXT", "desktop-linux")]
    command = docker + [
        "run",
        "--platform",
        "linux/arm64",
        "--name",
        name,
        "--network",
        network,
        "--read-only",
        "--cap-drop=ALL",
        "--security-opt=no-new-privileges",
        "--memory=512m",
        "--cpus=1",
        "--pids-limit=100",
        "--tmpfs",
        "/tmp",
        "-v",
        f"{pending}:/pending:rw",
        "-e",
        "HUB_REPORT_DIR=/pending",
        "-v",
        f"{binary}:/xb:ro",
        "-v",
        f"{kernel}:/sb:ro",
        "-v",
        f"{client}:/profile:ro",
        "-v",
        f"{cfg}:/cfg:ro",
        "-v",
        f"{pathlib.Path(__file__).resolve()}:/relay.py:ro",
        "-i",
        "python:3.12.11-slim-bookworm",
        "sh",
        "-c",
        "cd /tmp; /sb run -c /profile >&2 & (sleep 1; exec /xb -c /cfg >&2) & exec timeout 120 python -u /relay.py --guest",
    ]
    down = threading.Event()
    p = subprocess.Popen(
        command, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE
    )
    threading.Thread(
        target=relay, args=(p.stdout, p.stdin, False, down), daemon=True
    ).start()
    logs = []
    threading.Thread(target=lambda: logs.extend(p.stderr), daemon=True).start()

    def connected():
        probe = "import http.client; c=http.client.HTTPConnection('127.0.0.1',19910,timeout=1); c.request('GET','http://192.0.2.4:19912/ok'); r=c.getresponse();assert r.status==200 and r.read().strip()==b'hub-only'"
        result = subprocess.run(
            docker + ["exec", name, "python", "-c", probe],
            capture_output=True,
            timeout=5,
            check=False,
        )
        if result.returncode:
            assert b"Error response from daemon" not in result.stderr
            # A dead test client must never count as revocation.
            subprocess.run(
                docker
                + [
                    "exec",
                    name,
                    "python",
                    "-c",
                    "import socket;socket.create_connection(('127.0.0.1',19910),1)",
                ],
                check=True,
                timeout=4,
            )
        return result.returncode == 0

    def verify(label, want, ack=True, seconds=18):
        end = time.monotonic() + seconds
        while time.monotonic() < end:
            current = req(path)
            if (not ack or not current["pending"]) and connected() == want:
                print("PASS", mode, label, "forwarded", want)
                return
            time.sleep(0.45)
        raise AssertionError((mode, label, "pending", current["pending"]))

    try:
        time.sleep(2.5)
        verify("authorized", True)
        for _ in range(4):
            assert connected()
        time.sleep(3)
        req(path, {"enabled": False}, method="PATCH")
        verify("last user removed", False)
        req(path, {"enabled": False}, method="PATCH")
        verify("empty replay", False)
        req(path, {"enabled": True}, method="PATCH")
        verify("regrant", True)
        if mode == "machine":
            down.set()
            time.sleep(1)
            req(path, {"enabled": False}, method="PATCH")
            assert n["id"] in req(path)["pending"]
            verify("offline lease expired", False, False, 22)
            down.clear()
            verify("empty after reconnect", False, True, 25)
            req(path, {"enabled": True}, method="PATCH")
            verify("restored", True)
            req(path, {"groups": []}, method="PATCH")
            verify("group detached", False)
        data = req("/traffic?subscription=" + str(sub["id"]))
        total = sum(i["total"] for i in data)
        assert total > 0
        print("actual report bytes", total)
    finally:
        down.clear()
        subprocess.run(
            docker + ["stop", "-t", "1", name], capture_output=True, check=True
        )
        p.wait(timeout=8)
        safe = (
            b"".join(logs)
            .decode(errors="replace")
            .replace(n["key"], "[redacted]")
            .replace(machine["key"], "[redacted]")
        )
        (work / (mode + ".log")).write_text(safe)


if __name__ == "__main__":
    if "--guest" in sys.argv:
        relay(sys.stdin.buffer, sys.stdout.buffer, True)
    else:
        from e2e import work

        print(work)
        for variant in sys.argv[3:] or ["machine", "single"]:
            exercise(
                variant,
                pathlib.Path(sys.argv[1]).resolve(),
                pathlib.Path(sys.argv[2]).resolve(),
            )
