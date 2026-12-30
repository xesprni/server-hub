"""Three failed monitoring sends (DO unavailable, regardless of D1) leave the Hub control channel alive."""

import os, threading, subprocess, time, json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from lab import req, root, prefix, hub, work


class Sink(BaseHTTPRequestHandler):
    up = False

    def log_message(self, *a):
        pass

    def do_POST(self):
        self.rfile.read(int(self.headers["Content-Length"]))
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
    time.sleep(12)

    def statuses():
        return [
            r["status"]
            for r in req("/incidents?host=" + prefix)
            if r["source"] == "monitor-transport"
        ]

    assert statuses() == ["interrupted"], statuses()
    Sink.up = True
    time.sleep(7)
    assert statuses() == ["recovered", "interrupted"], statuses()
    print(
        "PASS real Agent against failing loopback monitor, exactly one transport interruption and one recovery in PG"
    )
finally:
    proc.terminate()
    proc.wait(timeout=5)
    endpoint.shutdown()
