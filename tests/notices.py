"""In-process SMTP, Telegram API and webhook doubles, loopback only."""

import json
import os
import socketserver
import threading
import time
from collections import Counter
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.request import Request, urlopen

from e2e import prefix, req

monitor = os.environ["MONITOR_URL"]
assert (
    monitor.startswith("http://127.0.0.1:") and os.environ["SMTP_TEST_PORT"] == "19830"
)
host = prefix + "notify"
seen = Counter()


class Sink(BaseHTTPRequestHandler):
    def do_POST(self):
        event = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        addressed = self.headers.get("X-Lab-Recipient") == "oncall"
        if self.path == "/telegram":
            event = json.loads(event["text"])
        assert self.path in ["/telegram", "/alert"]
        key = (self.path, event["id"])
        seen[key] += 1
        if addressed:
            seen["routed", event["id"]] += 1
        fail = self.path == "/alert" and seen[key] == 1
        self.send_response(503 if fail else 200)
        self.end_headers()
        self.wfile.write(b'{"ok":true}')

    def log_message(self, *args):
        pass


class SMTP(socketserver.StreamRequestHandler):
    def handle(self):
        addressed = False
        self.wfile.write(b"220 local.test\r\n")
        while line := self.rfile.readline():
            code = b"250 ok"
            if line.startswith(b"RCPT TO:"):
                addressed = b"ops@lab.invalid" in line
            if line.startswith(b"DATA"):
                self.wfile.write(b"354 go\r\n")
                key = None
                while data := self.rfile.readline():
                    if data == b".\r\n":
                        break
                    if data.lower().startswith(b"message-id:"):
                        key = data.split(b"<")[1].split(b"@")[0].decode()
                if key:
                    seen["smtp", key] += 1
                    if addressed:
                        seen["smtp_alias", key] += 1
                    if seen["smtp", key] == 1:
                        code = b"451 retry"
            if line.startswith(b"QUIT"):
                self.wfile.write(b"221 bye\r\n")
                return
            self.wfile.write(code + b"\r\n")


class LocalSMTP(socketserver.ThreadingTCPServer):
    allow_reuse_address = True
    daemon_threads = True


for srv in [
    ThreadingHTTPServer(("127.0.0.1", 19819), Sink),
    LocalSMTP(("127.0.0.1", 19830), SMTP),
]:
    threading.Thread(target=srv.serve_forever, daemon=True).start()


def wait(fn, limit=70):
    end = time.time() + limit
    while time.time() < end:
        if fn():
            return
        time.sleep(0.6)
    raise RuntimeError("local delivery timeout")


token = req("/enrollments", {"host": host, "group": prefix})["enrollment"]
agent = req(
    "/agent/register",
    {
        "os": "linux",
        "arch": "aarch64",
        "version": "lab",
        "protocol": 1,
        "caps": ["monitor", "probe"],
    },
    token,
)
rules = {
    "channels": ["webhook", "telegram", "smtp"],
    "failures": 1,
    "offline": 120,
    "priority": "critical",
    "recipient": "oncall",
    "targets": {"quiet": {"muteUntil": int(time.time()) + 600}},
}
req("/alert-rules", {"host": host, "rules": rules}, method="PUT")
wait(lambda: req("/alert-rules?host=" + host)["synced"])


def post(i, ok):
    data = {
        "seq": i,
        "at": int(time.time()),
        "host": host,
        "samples": [{"source": k, "value": 5, "ok": ok} for k in ["quiet", "endpoint"]],
    }
    with urlopen(
        Request(
            monitor + "/sample",
            json.dumps(data).encode(),
            headers={"Authorization": "Bearer " + agent["monitor"]},
        ),
        timeout=10,
    ) as r:
        assert r.status == 200


post(1, False)
post(2, False)
post(3, True)
wait(lambda: len(req("/incidents?host=" + host)) == 4)
events = req("/incidents?host=" + host)
for e in events:
    i = e["id"]
    if e["source"] == "quiet":
        assert e["muted"] and not any(
            seen[k, i] for k in ("/alert", "/telegram", "smtp")
        )
    else:
        wait(lambda i=i: seen["/alert", i] >= 2 and seen["smtp", i] >= 2)
        assert (
            seen["smtp_alias", i] == 2
            and seen["routed", i] == 3
            and seen["/telegram", i] == 1
            and seen["/alert", i] == 2
            and seen["smtp", i] == 2
        )
wait(
    lambda: (
        len([v for v in req("/notifications") if v["host"] == host and v["delivered"]])
        == 2
    )
)
print(
    "PASS 2 muted, 2 delivered; per event SMTP 451 then 250, webhook 503 then 200, Telegram once, 4 deduplicated inbox records"
)
