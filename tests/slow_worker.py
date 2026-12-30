"""Hold loopback Worker responses and observe database locks from the lab owner connection."""

import os, threading, socket, subprocess, time, secrets, concurrent.futures, json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from isolated import scratch
from urllib.request import Request, build_opener, ProxyHandler
from urllib.error import HTTPError

docker, url, db = scratch("latency")


class Server(ThreadingHTTPServer):
    request_queue_size = 64


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        payload = {"ok": True}
        if self.path == "/usage":
            with lock:
                running.append(1)
            if not release.wait(5):
                self.send_error(504)
                return
            payload = {"viewers": 0}
        if self.path in ("/history", "/incidents"):
            payload = []
        if self.path == "/settings":
            payload = body
        self.send_response(200)
        self.end_headers()
        self.wfile.write(json.dumps(payload).encode())


lock = threading.Lock()
running = []
release = threading.Event()
sink = Server(("127.0.0.1", 0), Handler)
threading.Thread(target=sink.serve_forever, daemon=True).start()


def launch(**config):
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        bind = "127.0.0.1:" + str(sock.getsockname()[1])
    env = {
        "PATH": os.environ["PATH"],
        "BIND": bind,
        "CONSOLE_ORIGIN": "http://127.0.0.1:5173",
        "DATABASE_URL": url,
        "DB_POOL": "2",
        **config,
    }
    proc = subprocess.Popen(
        ["target/debug/hub-api"], env=env, stdout=subprocess.DEVNULL
    )
    os.environ["TEST_HUB"] = "http://" + bind
    time.sleep(0.7)
    return proc


def scalar(sql):
    return int(
        subprocess.check_output(
            docker + ["psql", "-XAt", "-U", "postgres", "-d", db, "-c", sql], text=True
        ).strip()
    )


app = launch(
    MONITOR_URL="http://127.0.0.1:" + str(sink.server_port),
    CONTROL_KEY=secrets.token_hex(32),
)
try:
    from lab import agent, prefix, req

    h = prefix + "slow"
    agent_key = agent(h, prefix, ["monitor"])
    with concurrent.futures.ThreadPoolExecutor(16) as pool:
        tasks = [pool.submit(req, "/usage?host=" + h) for _ in range(16)]
        for _ in range(30):
            if len(running) == 16:
                break
            time.sleep(0.08)
        idle = scalar(
            "select count(*) from pg_stat_activity where usename='hub_app' and datname=current_database() and state like 'idle in transaction%'"
        )
        start = time.monotonic()
        req("/me")
        req("/hosts/" + h + "/policy", {"policy": []}, method="PUT")
        elapsed = time.monotonic() - start
        release.set()
        assert len(running) == 16 and not idle and elapsed < 1.5, (
            len(running),
            idle,
            elapsed,
        )
        for t in tasks:
            try:
                t.result()
            except AssertionError as exc:
                assert exc.args[0][1] == 403
            else:
                raise AssertionError("permission change during outbound call")
        print(
            "PASS 16 pending Worker responses, DB_POOL=2, idle in transaction",
            idle,
            "me and policy change ms",
            round(elapsed * 1000, 2),
            "all 16 rechecked 403",
        )
finally:
    release.set()
    app.terminate()
    app.wait()
    sink.shutdown()
app = launch(PEER_RPS="10", CREDENTIAL_RPS="4")
try:
    # This app uses the same restricted DB, with no monitoring credentials.
    before = scalar("select count(*) from audit where actor='anonymous'")
    opener = build_opener(ProxyHandler({}))
    status = []
    for i in range(50):
        r = Request(
            os.environ["TEST_HUB"] + "/me",
            headers={
                "X-Forwarded-For": "192.0.2." + str(i),
                "Authorization": "Bearer " + "lab-invalid-" + str(i).zfill(40),
            },
        )
        try:
            opener.open(r, timeout=2)
        except HTTPError as exc:
            status.append(exc.status)
    assert 401 in status and 429 in status and set(status) == {401, 429}
    assert scalar("select count(*) from audit where actor='anonymous'") == before
    print(
        "PASS invalid bearer",
        status.count(401),
        "limited",
        status.count(429),
        "anonymous writes 0",
    )
    import lab

    lab.hub = os.environ["TEST_HUB"]
    time.sleep(2.1)
    assert req("/me")["name"] == "admin"
    limited = False
    for _ in range(10):
        try:
            req("/me")
        except AssertionError as exc:
            assert exc.args[0][1] == 429
            limited = True
            break
    assert limited
    assert "policy" in req("/agent/poll", {"protocol": 1}, key=agent_key)
    print(
        "PASS valid admin after anonymous pressure, independent Agent 200 while admin credential is throttled"
    )
finally:
    app.terminate()
    app.wait()
