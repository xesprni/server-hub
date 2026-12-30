"""Stop only this test's child for ten actual minutes. Use a separate local test Worker."""

import os, threading, socket, subprocess, time, json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from isolated import scratch

_, url, db = scratch("outage")
with socket.socket() as reserve:
    reserve.bind(("127.0.0.1", 0))
    bind = "127.0.0.1:" + str(reserve.getsockname()[1])
os.environ["TEST_HUB"] = "http://" + bind
from lab import req, prefix, Request, urlopen

monitor = os.environ["MONITOR_URL"]
assert monitor == "http://127.0.0.1:18793"
h = prefix + "offline"
seen = []


class Hook(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        data = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        if data.get("host") == h:
            seen.append(data["id"])
        self.send_response(200)
        self.end_headers()
        self.wfile.write(b'{"ok":true}')


def launch():
    p = subprocess.Popen(
        ["target/debug/hub-api"],
        env={
            "DATABASE_URL": url,
            "MONITOR_URL": monitor,
            "CONTROL_KEY": os.environ["CONTROL_KEY"],
            "SYNC_SECONDS": "2",
            "CONFIG_SECONDS": "1",
            "CONSOLE_ORIGIN": "http://127.0.0.1:5173",
            "BIND": bind,
            "PATH": os.environ["PATH"],
        },
        stdout=subprocess.DEVNULL,
    )
    time.sleep(0.7)
    assert p.poll() is None
    return p


server = ThreadingHTTPServer(("127.0.0.1", 19819), Hook)
threading.Thread(target=server.serve_forever, daemon=True).start()
app = launch()
try:
    key = req("/enrollments", {"host": h, "group": h})["enrollment"]
    secret = req(
        "/agent/register",
        {
            "os": "linux",
            "arch": "aarch64",
            "version": "test",
            "caps": ["monitor"],
            "protocol": 1,
        },
        key,
    )["monitor"]
    req(
        "/alert-rules",
        {"host": h, "rules": {"channels": ["webhook"], "failures": 2, "offline": 180}},
        method="PUT",
    )
    for _ in range(80):
        if req("/alert-rules?host=" + h)["synced"]:
            break
        time.sleep(0.2)
    else:
        raise RuntimeError("monitor registration timeout")

    def sample(seq, ok):
        payload = {
            "host": h,
            "seq": seq,
            "at": int(time.time()),
            "samples": [{"source": "site", "ok": ok, "value": 1 if ok else None}],
        }
        with urlopen(
            Request(
                monitor + "/sample",
                json.dumps(payload).encode(),
                headers={"Authorization": "Bearer " + secret},
            ),
            timeout=5,
        ) as r:
            assert r.status == 200

    sample(1, True)
    app.terminate()
    app.wait(timeout=8)
    start = time.monotonic()
    sample(2, False)
    sample(3, False)
    time.sleep(1)
    sample(4, True)
    time.sleep(1)
    print("Hub child stopped, messages received", len(seen), "at", int(time.time()))
    seq = 4
    while time.monotonic() - start < 605:
        time.sleep(min(25, 605 - (time.monotonic() - start)))
        seq += 1
        sample(seq, True)
    elapsed = time.monotonic() - start
    assert elapsed >= 605 and len(set(seen)) == len(seen) == 2
    app = launch()
    for _ in range(60):
        events = req("/incidents?host=" + h)
        if len(events) == 2:
            break
        time.sleep(0.5)
    time.sleep(5)
    check = req("/incidents?host=" + h)
    assert len(check) == 2 and {e["id"] for e in check} == set(seen)
    print(
        "PASS Hub stopped for",
        round(elapsed, 2),
        "s, samples",
        seq,
        "2 independent webhook events, 2 unique inbox events after restart and repeated sync",
    )
finally:
    if app.poll() is None:
        app.terminate()
        app.wait(timeout=8)
    server.shutdown()
