"""Check a release binary built with both development features requested."""

import os, secrets, subprocess, tempfile, time
from urllib.error import HTTPError
from urllib.request import Request
from uuid import uuid4
from portal_ci import base, http, loopback
from isolated import local_pg
from urllib.parse import urlsplit

_, db = local_pg()
url = os.environ["PORTAL_URL"]
endpoint = urlsplit(url)
assert (endpoint.username, endpoint.hostname, endpoint.port, endpoint.path) == (
    "portal_runtime",
    "127.0.0.1",
    urlsplit(db).port,
    "/hub",
)
args = ["target/release/portal-api"]
origin = "https://portal.example.invalid"
cfg = dict(
    **base,
    PORTAL_KEY=secrets.token_hex(32),
    BIND=loopback(),
    DATABASE_URL=url,
    PORTAL_ORIGIN=origin,
    PORTAL_WRITES="1",
)
with tempfile.TemporaryDirectory() as path:
    for mode, flags in [
        ([], dict(PORTAL_MAILBOX=path)),
        ([], dict(P2_SANDBOX="1")),
        (["hook"], dict(P2_SANDBOX="1")),
        (["settle"], dict(P2_SANDBOX="1")),
    ]:
        p = subprocess.run(
            args + mode,
            env={**cfg, **flags, "APP_ENV": "development"},
            capture_output=True,
            timeout=10,
        )
        assert p.returncode != 0 and (
            b"sandbox forbidden" in p.stderr or b"delivery forbidden" in p.stderr
        )
p = subprocess.Popen(args, env=cfg, stdout=subprocess.DEVNULL)
root = "http://" + cfg["BIND"]
try:
    for _ in range(60):
        assert p.poll() is None
        try:
            with http.open(root + "/auth/context", timeout=2) as r:
                assert r.status == 200
                challenge = r.headers["Set-Cookie"].split(";")[0]
                break
        except OSError:
            time.sleep(0.1)
    else:
        raise AssertionError("release not ready")
    for path in [
        "/sandbox",
        "/webhooks/" + str(uuid4()),
        "/orders/" + str(uuid4()) + "/resume",
    ]:
        req = Request(
            root + path,
            b'{"scenario":"success"}',
            {
                "Content-Type": "application/json",
                "Origin": origin,
                "Cookie": challenge,
                "X-Portal-Csrf": challenge.split("=")[1],
                "Idempotency-Key": str(uuid4()),
            },
        )
        try:
            http.open(req, timeout=3)
        except HTTPError as error:
            assert error.code == 404
        else:
            raise AssertionError("development or private handler exposed")
    print(
        "PASS release rejects four misconfigurations, three public requests return 404"
    )
finally:
    p.terminate()
    p.wait(timeout=10)
