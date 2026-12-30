"""Actual pinned overlay and restricted local Hub. No real traffic, accounts or keys."""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
import os, json, subprocess, sys, threading, time
from lab import req, hub, prefix, work, Request, urlopen, HTTPError

binary = Path(sys.argv[1]).resolve()
assert binary.is_file() and binary.is_relative_to(work.parent.parent.resolve())
nodes = [
    req(
        "/nodes",
        {
            "grp": prefix,
            "name": prefix + str(i),
            "address": "127.0.0.1",
            "port": 30420 + i,
        },
    )
    for i in range(2)
]
old, good = [
    req("/subscriptions", {"name": prefix + str(i), "nodes": [nodes[0]["id"]]})["id"]
    for i in range(2)
]
path = lambda i: "/subscriptions/" + str(i)
pending = work / "pending"
mode = 503
held_request = threading.Event()
release_request = threading.Event()
hits = []


class Local(BaseHTTPRequestHandler):
    def do_POST(self):
        assert self.path == "/api/server/report"
        body = self.rfile.read(int(self.headers["Content-Length"]))
        event = json.loads(body).get("event")
        if event and mode == "hold" and str(good) in json.loads(body)["traffic"]:
            held_request.set()
            release_request.wait(2.8)
        elif event and isinstance(mode, int) and mode:
            self.send_response(mode)
            if mode == 429:
                self.send_header("Retry-After", "2")
            self.end_headers()
            return
        try:
            reply = urlopen(
                Request(
                    hub + self.path, body, headers={"Content-Type": "application/json"}
                ),
                timeout=4,
            )
        except HTTPError as e:
            reply = e
        if event:
            hits.append(reply.status)
        self.send_response(reply.status)
        self.end_headers()
        self.wfile.write(reply.read())

    def log_message(self, *a):
        pass


sink = ThreadingHTTPServer(("127.0.0.1", 0), Local)
threading.Thread(target=sink.serve_forever, daemon=True).start()


def run(uid, phase="first", node=nodes[0]):
    env = {
        "PATH": os.environ["PATH"],
        "HUB_REPORT_DIR": str(pending),
        "LOCAL_PHASE": phase,
        "LOCAL_NODE": str(node["id"]),
        "LOCAL_USER": str(uid),
        "LOCAL_SECRET": node["key"],
        "LOCAL_RECEIVER": "http://127.0.0.1:" + str(sink.server_port),
    }
    return subprocess.run(
        [binary, "-test.run", "^TestDurableAccounting$"],
        cwd=work,
        env=env,
        timeout=22,
        capture_output=True,
    )


try:
    assert run(old).returncode == 0
    original = next(pending.glob("*.packet"))
    evidence = original.read_bytes()
    assert nodes[0]["key"].encode() not in evidence
    req(path(old), {"nodes": [nodes[1]["id"]]}, method="PATCH")
    mode = 0
    run(good)
    print("Hub usage statuses", hits, "healthy up", req(path(good))["up"])
    assert hits == [403, 200] and req(path(good))["up"] == 111
    held = next(pending.glob("*.unbound"))
    assert held.read_bytes() == evidence and held.stat().st_mode & 0o777 == 0o600
    req(path(old), {"nodes": [nodes[0]["id"]]}, method="PATCH")
    held.rename(original)
    assert run(good, "resume").returncode == 0
    assert req(path(old))["up"] == 111
    original.write_bytes(evidence)
    original.chmod(0o600)
    assert run(good, "resume").returncode == 0 and req(path(old))["up"] == 111
    original.write_bytes(b"{")
    original.chmod(0o600)
    run(good)
    assert next(pending.glob("*.corrupt")).read_bytes() == b"{"
    assert req(path(good))["up"] == 222
    print(
        "PASS offline unbinding, held bytes, restore and duplicate replay, corrupt packet isolated, next two deltas billed once"
    )
    for reason in (400, 401, 403, 409, 429):
        mode = reason
        p = run(good)
        assert p.returncode == 0
        queued = next(pending.glob("*.packet"))
        assert queued.stat().st_mode & 0o777 == 0o600
        if reason == 429:
            mode = 0
            assert run(good, "resume").returncode != 0
            assert queued.exists()
            time.sleep(2.05)
        mode = 0
        assert run(good, "resume").returncode == 0
        assert not queued.exists()
    assert req(path(good))["up"] == 777
    print(
        "PASS ambiguous 400/409, credentials, generic denial and 429 persisted across processes"
    )
    # Simulate interruption between fsync and rename, then an expired owner.
    mode = 401
    run(good)
    queued = next(pending.glob("*.packet"))
    start = queued.name[:65]
    queued.rename(queued.with_suffix(".packet.tmp"))
    lease = pending / (start + "lease-orphan")
    lease.touch(mode=0o600)
    os.utime(lease, (1, 1))
    partial = pending / (start + "bad.packet.tmp")
    partial.write_bytes(b"{")
    partial.chmod(0o600)
    mode = 0
    assert run(good, "resume").returncode == 0 and not lease.exists()
    assert (
        not list(pending.glob("*.tmp"))
        and next(pending.glob("*.partial")).read_bytes() == b"{"
    )
    assert req(path(good))["up"] == 888
    print(
        "PASS interrupted publication republished, abandoned lease recovered, truncated tmp held"
    )
    from concurrent.futures import ThreadPoolExecutor

    other = req(
        "/subscriptions", {"name": prefix + "other", "nodes": [nodes[1]["id"]]}
    )["id"]
    mode = "hold"
    with ThreadPoolExecutor(2) as pool:
        blocked = pool.submit(run, good)
        assert held_request.wait(2)
        try:
            fast = pool.submit(run, other, "first", nodes[1])
            fast.result(timeout=1.8)
            assert not blocked.done() and req(path(other))["up"] == 111
        finally:
            release_request.set()
        blocked.result()
    mode = 0
    assert req(path(good))["up"] == 999
    print("PASS second node committed under first partition HTTP stall")
    # Real server denies an id reused with another payload. Retain original packet bytes.
    mode = 401
    run(good)
    queued = next(pending.glob("*.packet"))
    evidence = queued.read_bytes()
    parsed = json.loads(evidence)
    req(
        "/api/server/report",
        {
            **parsed,
            "traffic": {str(good): [1, 0]},
            "node_id": nodes[0]["id"],
            "token": nodes[0]["key"],
        },
        key=None,
    )
    mode = 0
    run(good)
    assert (
        next(pending.glob("*.conflict")).read_bytes() == evidence
        and req(path(good))["up"] == 1111
    )
    print("PASS real conflict isolated, later packet billed")
    # Count held evidence as well as pending bytes. A full queue can still drain.
    mode = 401
    run(good)
    slots = 512 - len(list(pending.glob(start + "*")))
    for i in range(slots):
        (pending / (start + str(i) + ".partial")).touch(mode=0o600)
    mode = 0
    assert run(good, "full").returncode == 0
    assert not list(pending.glob("*.packet"))
    assert req(path(good))["up"] == 1222
    assert run(good, "confirmed").returncode == 0 and req(path(good))["up"] == 1333
    print("PASS 512 slots backpressure, persisted event drained, capacity reused")
finally:
    release_request.set()
    sink.shutdown()
