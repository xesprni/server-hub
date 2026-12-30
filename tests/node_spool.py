"""Launch the compiled panel package three times against the restricted local Hub."""

from lab import work, prefix, req, hub, Request, urlopen
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import threading, json, os, subprocess, sys
from pathlib import Path

test = Path(sys.argv[1]).resolve()
assert test.is_file() and str(test).startswith(str(work.parent.parent.resolve()) + "/")
node = req(
    "/nodes", {"grp": prefix, "name": prefix, "address": "127.0.0.1", "port": 30223}
)
sub = req("/subscriptions", {"name": prefix, "nodes": [node["id"]]})
pending = work / "pending"
hits = []


class Sink(BaseHTTPRequestHandler):
    def do_POST(self):
        assert self.path == "/api/server/report"
        body = self.rfile.read(int(self.headers["Content-Length"]))
        parsed = json.loads(body)
        with urlopen(
            Request(
                hub + self.path, body, headers={"Content-Type": "application/json"}
            ),
            timeout=4,
        ) as response:
            result = response.read()
        if "event" in parsed:
            hits.append((parsed["event"], parsed["at"]))
            if len(hits) <= 6:
                self.send_response(503)
                self.end_headers()
                return
        self.send_response(200)
        self.end_headers()
        self.wfile.write(result)

    def log_message(self, *args):
        pass


sink = ThreadingHTTPServer(("127.0.0.1", 0), Sink)
threading.Thread(target=sink.serve_forever, daemon=True).start()


def run(phase):
    env = {
        "PATH": os.environ["PATH"],
        "HUB_REPORT_DIR": str(pending),
        "LOCAL_PHASE": phase,
        "LOCAL_SECRET": node["key"],
        "LOCAL_NODE": str(node["id"]),
        "LOCAL_USER": str(sub["id"]),
        "LOCAL_RECEIVER": "http://127.0.0.1:" + str(sink.server_port),
    }
    subprocess.run(
        [test, "-test.run", "^TestDurableAccounting$"],
        cwd=work,
        env=env,
        timeout=20,
        check=True,
    )
    for path in pending.glob("*.packet"):
        assert (
            "token" not in path.read_text()
            and node["key"] not in path.read_text()
            and path.stat().st_mode & 0o777 == 0o600
        )


try:
    run("first")
    assert len(list(pending.glob("*.packet"))) == 1
    assert req("/subscriptions/" + str(sub["id"]))["up"] == 111
    req("/subscriptions/" + str(sub["id"]) + "/reset", {})
    run("second")
    assert len(list(pending.glob("*.packet"))) == 2
    assert req("/subscriptions/" + str(sub["id"]))["up"] == 0
    run("resume")
    assert len(hits) == 8 and len(set(hits[:7])) == 1 and hits[7][0] != hits[0][0], len(
        hits
    )
    assert len(list(pending.glob("*.packet"))) == 0
    assert req("/subscriptions/" + str(sub["id"]))["up"] == 111
    row = req("/traffic?subscription=" + str(sub["id"]))[0]
    assert row["total"] == 666 and row["reports"] == 2
    print(
        "PASS six lost replies after real commits, three separate client processes, two identical deltas persisted separately, original id seven times, two rows 666 bytes, post-reset 333"
    )
finally:
    sink.shutdown()
