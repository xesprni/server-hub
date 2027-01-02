"""Isolated kernel acceptance. The driver only copies synthetic credentials.
The container has no external interface. Local Shadowsocks listeners route
to per-node echo sinks, never to the hostnames under test.
"""

import json
import secrets
import socket
import socketserver
import struct
import subprocess as sp
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit
from urllib.request import ProxyHandler, build_opener

p = Path("/media")
config = json.loads((p / "config").read_text())
inputs = json.loads((p / "children").read_text())
rows = {urlsplit(k).path: v.encode() for k, v in inputs.items()}
ports = {urlsplit(k).port for k in inputs}
rules = config["rules"]
# Some Linux kernels create inactive tunnel devices even with network=none.
# Require loopback to be the only interface with IFF_UP.
assert {
    name
    for _, name in socket.if_nameindex()
    if int((Path("/sys/class/net") / name / "flags").read_text(), 0) & 1
} == {"lo"}
assert len(ports) == 1 and all(urlsplit(k).hostname == "127.0.0.1" for k in inputs)
seen = set()
received = []


class Response(BaseHTTPRequestHandler):
    def log_message(self, *a, **kw):
        pass

    def do_GET(self):
        if self.path not in rows:
            self.send_error(404)
            return
        data = rows[self.path]
        self.send_response(200)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Content-Type", "application/yaml")
        self.end_headers()
        self.wfile.write(data)
        seen.add(self.path)


class Local(ThreadingHTTPServer):
    request_queue_size = 150


s = Local(("127.0.0.1", next(iter(ports))), Response)
threading.Thread(target=s.serve_forever, daemon=True).start()
home = Path("/tmp/probe")
home.mkdir()
exe = [str(p / "mihomo"), "-d", str(home), "-f", "/media/yaml"]
proxies = config["proxies"]
assert all(x["server"] == "127.0.0.1" and x["type"] == "ss" for x in proxies)
nodes = sorted(x["name"] for x in proxies)
reserved = {x["port"] for x in proxies} | ports | {7890, 1053}


def port():
    for _ in range(200):
        n = 31000 + secrets.randbelow(14500)
        if n in reserved:
            continue
        with socket.socket() as check:
            try:
                check.bind(("127.0.0.1", n))
            except OSError:
                continue
            reserved.add(n)
            return n
    raise ValueError()


addr = "127.0.0.1:" + str(port())


class Sink(socketserver.BaseRequestHandler):
    def handle(self):
        self.request.settimeout(2)
        try:
            data = self.request.recv(256)
            if data.startswith(b"LAB-"):
                received.append((self.server.node, data))
                self.request.sendall(b"ACK-" + data)
                self.request.recv(2)
        except OSError:
            pass


class Dummy(socketserver.ThreadingTCPServer):
    def handle_error(self, *args):
        pass


inbounds = []
routes = []
for i, x in enumerate(proxies):
    tag = "in-" + str(i)
    t = Dummy(("127.0.0.1", port()), Sink)
    t.node = x["name"]
    threading.Thread(target=t.serve_forever, daemon=True).start()
    inbounds.append(
        {
            "type": "shadowsocks",
            "tag": tag,
            "listen": "127.0.0.1",
            "listen_port": x["port"],
            "method": x["cipher"],
            "password": x["password"],
            "network": "tcp",
        }
    )
    routes.append(
        {
            "inbound": tag,
            "action": "route",
            "outbound": "sink",
            "override_address": "127.0.0.1",
            "override_port": t.server_address[1],
        }
    )
(home / "local.json").write_text(
    json.dumps(
        {
            "log": {"level": "error"},
            "inbounds": inbounds,
            "outbounds": [{"type": "direct", "tag": "sink"}],
            "route": {"rules": routes},
        }
    )
)
http = build_opener(ProxyHandler({}))


def api(path):
    with http.open("http://" + addr + "/" + path, timeout=6) as req:
        return json.load(req)


def act(host, port, udp):
    dest = b"\x03" + bytes([len(host)]) + host.encode() + struct.pack(">H", port)
    with socket.create_connection(("127.0.0.1", 7890), timeout=1.3) as conn:
        conn.sendall(b"\x05\x01\x00")
        assert conn.recv(2) == b"\x05\x00"
        if udp:
            conn.sendall(b"\x05\x03\x00\x01" + bytes(6))
            msg = conn.recv(280)
            assert msg[:2] == b"\x05\x00"
            with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as stream:
                stream.sendto(
                    b"\x00\x00\x00" + dest + b"probe",
                    ("127.0.0.1", int.from_bytes(msg[-2:], "big")),
                )
                time.sleep(0.12)
        else:
            nonce = b"LAB-" + secrets.token_bytes(14)
            conn.sendall(b"\x05\x01\x00" + dest)
            try:
                response = conn.recv(280)
                if response[:2] == b"\x05\x00":
                    conn.sendall(nonce)
                    if conn.recv(128) == b"ACK-" + nonce:
                        node, body = received[-1]
                        assert body == nonce
                        rows = [
                            r
                            for r in api("connections")["connections"]
                            if r["metadata"]["host"] == host
                            and r["metadata"]["network"] == "tcp"
                        ]
                        assert len(rows) == 1
                        return node, rows[0]["chains"]
            except OSError:
                pass
            time.sleep(0.12)
    return None, []


def hits():
    return [x["extra"]["hitCount"] for x in api("rules")["rules"]]


def tests():
    state = api("proxies")["proxies"]
    groups = json.loads((p / "preview").read_text())["groups"]

    def chain(key):
        path = [key]
        while state[key].get("now"):
            key = state[key]["now"]
            assert key not in path
            path.append(key)
        return path

    print("NOW", chain("默认代理"), chain("其他地区"))
    print("ALL", state["全部节点"]["all"])
    print("OTHER", state["其他地区"]["all"])
    assert state["全部节点"]["now"] == nodes[0] and state["全部节点"]["all"] == nodes
    assert state["其他地区"]["all"] == ([n for n in nodes if "DE-" in n] or ["REJECT"])
    assert state["其他地区"]["now"] == state["其他地区"]["all"][0]
    for group in groups:
        assert state[group["name"]]["all"] == group["ordered"], group["name"]
    previous = hits()
    cases = [
        (host, 443, False, None)
        for host in [
            "browserleaks.com",
            "github.com",
            "api.openai.com",
            "www.google.com",
        ]
    ]
    for i in range(17, 31, 2):
        name = rules[i + 1].split(",")[1]
        cases.extend(
            [(name, 8443, True, i), (name, 443, True, i), (name, 8443, False, i + 1)]
        )
    for name in ["browserleaks.com", "www.browserleaks.com", "sub.x.browserleaks.com"]:
        cases.extend(
            [(name, 8443, True, 42), (name, 443, True, 31), (name, 8443, False, 43)]
        )
    cases.extend(
        [
            ("mask.icloud.com", 3478, True, 1),
            ("browserleaks.com", 3478, True, 1),
            ("stun.browserleaks.com", 8443, True, 0),
        ]
    )
    for host, port, udp, expected in cases:
        node, actual = act(host, port, udp)
        current = hits()
        changed = [n for n, (x, y) in enumerate(zip(previous, current)) if x != y]
        previous = current
        index = expected if expected is not None else changed[0]
        route = rules[index].removesuffix(",no-resolve").split(",")[-1]
        path = chain(route)
        if expected is None:
            print("verified TCP", host, actual)
        assert changed and index in changed and all(n >= index for n in changed), (
            host,
            index,
            changed,
        )
        if udp:
            assert path == ["REJECT"] and not node
        elif host not in (
            "browserleaks.com",
            "github.com",
            "api.openai.com",
            "www.google.com",
        ) and not host.endswith(".browserleaks.com"):
            assert path == ["Apple", "DIRECT"] and not node
        else:
            assert node == nodes[0] and actual == path[::-1] and node == path[-1]
            assert path[:-1] == {
                "api.openai.com": ["OpenAI", "AI", "默认代理", "全部节点"],
                "www.google.com": ["Google", "默认代理", "全部节点"],
            }.get(host, ["默认代理", "全部节点"])
    print("PASS", len(cases), "first matches", len(received), "loopback replies")


with open("/dev/null", "wb") as log:
    args = {"env": {"HOME": str(home)}, "cwd": home, "stdout": log, "stderr": log}
    with sp.Popen(
        ["/media/sing-box", "run", "-c", str(home / "local.json")], **args
    ) as proxy:
        try:
            time.sleep(1)
            assert proxy.poll() is None
            sp.run(exe + ["-t"], timeout=40, check=True, **args)
            print("PASS mihomo config")
            with sp.Popen(exe + ["-ext-ctl", addr], **args) as client:
                try:
                    for _ in range(450):
                        if (
                            client.poll() is not None
                            or len(list(home.glob("rules/*.yaml"))) == 79
                        ):
                            break
                        time.sleep(0.1)
                    time.sleep(0.7)
                    assert client.poll() is None
                    counts = {
                        k: v["ruleCount"]
                        for k, v in api("providers/rules")["providers"].items()
                    }
                    print(
                        "kernel",
                        api("version")["version"],
                        len(counts),
                        sum(counts.values()),
                        len(api("rules")["rules"]),
                        len(seen),
                    )
                    assert (
                        len(seen) == len(counts) == 79
                        and all(counts.values())
                        and len(api("rules")["rules"]) == len(rules)
                    )
                    tests()
                finally:
                    client.terminate()
                    client.wait(timeout=6)
        finally:
            if proxy.poll() is None:
                proxy.terminate()
            proxy.wait(timeout=6)
