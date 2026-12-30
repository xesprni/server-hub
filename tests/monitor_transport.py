"""Three failed monitoring sends (DO unavailable, regardless of D1) leave the Hub control channel alive."""

import os, threading, subprocess, time, json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from lab import req, root, prefix, hub, work


class Sink(BaseHTTPRequestHandler):
    up = False
    hits = []

    def log_message(self, *a):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
        self.hits.append(time.monotonic())
        if len(self.hits) <= 3:
            self.send_response(429)
            self.send_header("Retry-After", "2")
        else:
            self.send_response(200 if self.up else 503)
        self.end_headers()
        self.wfile.write(b'{"interval":1,"targets":[]}')


endpoint = ThreadingHTTPServer(("127.0.0.1", 0), Sink)
threading.Thread(target=endpoint.serve_forever, daemon=True).start()
path = work / "policy.json"
path.write_text(
    json.dumps(
        {
            "hub": hub,
            "state": str(work / "state"),
            "caps": ["monitor"],
            "pollMs": 200,
            "monitor": "http://127.0.0.1:" + str(endpoint.server_port),
        }
    )
)
k = req("/enrollments", {"host": prefix, "group": prefix})["enrollment"]
proc = subprocess.Popen(
    [root / "target/debug/agent", path],
    env={"PATH": os.environ["PATH"], "ENROLLMENT": k},
)
try:

    def statuses():
        return [
            r["status"]
            for r in req("/incidents?host=" + prefix)
            if r["source"] == "monitor-transport"
        ]

    for _ in range(100):
        if len(Sink.hits) >= 4:
            break
        time.sleep(0.1)
    assert len(Sink.hits) == 4 and not statuses(), statuses()
    for _ in range(100):
        if statuses():
            break
        time.sleep(0.1)
    spans = [round(b - a, 2) for a, b in zip(Sink.hits, Sink.hits[1:])]
    assert len(spans) >= 5 and min(spans) >= 1.95 and spans[4] >= 3.95, spans
    print("PASS three 429 without transport alarm, transient 503 intervals", spans)
    assert statuses() == ["interrupted"], statuses()
    Sink.up = True
    time.sleep(9)
    assert statuses() == ["recovered", "interrupted"], statuses()
    print(
        "PASS real Agent against failing loopback monitor, exactly one transport interruption and one recovery in PG"
    )
finally:
    proc.terminate()
    proc.wait(timeout=5)
    endpoint.shutdown()
