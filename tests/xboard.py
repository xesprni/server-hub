"""Run the upstream Linux ARM binary with no external network. Test-only transport.
Its hard-coded client request line is normalized before it leaves the container.
No versioned path is registered on the Hub.
"""

import pathlib
import socket
import subprocess
import sys
import threading
import time
from base64 import b64decode, b64encode


def relay(reader, writer, client=False):
    connections = {}
    mutex = threading.Lock()

    def packet(index, data):
        with mutex:
            writer.write(str(index).encode() + b" " + b64encode(data) + b"\n")
            writer.flush()

    def send(index, sock):

        try:
            while data := sock.recv(65536):
                if client and (data.startswith((b"GET ", b"POST "))):
                    line, sep, body = data.partition(b"\r\n")
                    # The upstream build supplies a version in the request target.
                    import re

                    line = re.sub(
                        rb"^(GET|POST) /api/v[12]/server/", rb"\1 /api/server/", line
                    )
                    data = line + sep + body
                packet(index, data)
        except OSError:
            pass
        finally:
            packet(index, b"")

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

    if client:
        threading.Thread(target=accept, daemon=True).start()
    for line in reader:
        i, payload = line.rstrip(b"\n").split(b" ", 1)
        i = int(i)
        if not payload:
            if i in connections:
                connections.pop(i).close()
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


if __name__ == "__main__":
    if "--guest" in sys.argv:
        relay(sys.stdin.buffer, sys.stdout.buffer, True)
    else:
        from e2e import prefix, req, work

        binary = pathlib.Path(sys.argv[1]).resolve()
        for mode in ["single", "machine"]:
            machine = req("/machines", {})
            node = req(
                "/nodes",
                {
                    "name": prefix + mode,
                    "address": "127.0.0.1",
                    "port": 19909,
                    "grp": prefix,
                    "machine": machine["id"],
                },
            )
            sub = req("/subscriptions", {"name": "Local", "nodes": [node["id"]]})
            cfg = work / (mode + ".yml")
            endpoint = "  url: http://127.0.0.1:19818\n"
            auth = (
                ("  token: " + node["key"] + "\n  node_id: " + str(node["id"]) + "\n")
                if mode == "single"
                else (
                    "machine:\n  token: "
                    + machine["key"]
                    + "\n  machine_id: "
                    + str(machine["id"])
                    + "\n"
                )
            )
            cfg.write_text("panel:\n" + endpoint + auth + "log:\n  level: info\n")
            # The guest gets only a loopback interface and a pipe to the lab.
            command = [
                "docker",
                "--context",
                "desktop-linux",
                "run",
                "--platform",
                "linux/arm64",
                "--name",
                "hub-xb-" + prefix + mode,
                "--network",
                "none",
                "--read-only",
                "--cap-drop=ALL",
                "--security-opt=no-new-privileges",
                "--memory=384m",
                "--cpus=1",
                "--pids-limit=100",
                "--tmpfs",
                "/tmp",
                "-v",
                f"{binary}:/xb:ro",
                "-v",
                f"{cfg}:/cfg:ro",
                "-v",
                f"{pathlib.Path(__file__).resolve()}:/relay.py:ro",
                "-i",
                "python:3.12.11-slim-bookworm",
                "sh",
                "-c",
                "(sleep 1; timeout 12 /xb -c /cfg >&2; kill -TERM 1) & exec timeout 16 python -u /relay.py --guest",
            ]
            p = subprocess.Popen(
                command,
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
            )
            t = threading.Thread(target=relay, args=(p.stdout, p.stdin), daemon=True)
            t.start()
            time.sleep(5)
            req("/subscriptions/" + str(sub["id"]), {"enabled": False}, method="PATCH")
            logs = p.stderr.read().decode(errors="replace")
            p.wait(timeout=30)
            # Strip the lab tokens from retained diagnostics.
            state = next(n for n in req("/nodes") if n["id"] == node["id"])
            print(
                mode,
                "connected",
                bool(state["seen"]),
                "sync",
                bool(state["synced"]),
                "markers",
                [
                    (k, logs.lower().count(k))
                    for k in (
                        "error",
                        "warn",
                        "users",
                        "started",
                        "websocket",
                        "connected",
                        "ws ",
                    )
                ],
            )
            (work / (mode + ".log")).write_text(
                logs.replace(node["key"], "[redacted]").replace(
                    machine["key"], "[redacted]"
                )
            )
            assert (
                state["seen"]
                and state["synced"]
                and "started, 1 users" in logs
                and "users payload empty" not in logs
            )
