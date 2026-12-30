"""Observe the first close frame directly. Test-only loopback HTTP and RFC 6455."""

import os, base64, secrets, socket, time, json
from urllib.parse import urlsplit
from lab import req, role, prefix, urlopen, Request, HTTPError

url = os.environ["MONITOR_URL"]
worker = urlsplit(url)
assert worker.hostname == "127.0.0.1" and worker.port
h = prefix + "frame"


def enroll(group):
    ticket = req("/enrollments", {"host": h, "group": group})["enrollment"]
    return req(
        "/agent/register",
        {
            "protocol": 1,
            "os": "linux",
            "arch": "aarch64",
            "version": "one",
            "caps": ["monitor"],
        },
        ticket,
    )


def synced():
    for _ in range(60):
        if req("/alert-rules?host=" + h)["synced"]:
            return
        time.sleep(0.25)
    raise RuntimeError("pending")


agent = enroll(prefix)
synced()
key = role("reader", ["monitor"])
assert set(req("/hosts/" + h, key=key)) == {"id", "grp", "rules"}


def connect():
    token = req("/monitor-ticket", {"host": h}, key)["ticket"]
    sock = socket.create_connection(("127.0.0.1", worker.port), timeout=8)
    nonce = base64.b64encode(secrets.token_bytes(16)).decode()
    sock.sendall(
        f"GET /live?ticket={token} HTTP/1.1\r\nHost: {worker.netloc}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: {nonce}\r\nSec-WebSocket-Version: 13\r\n\r\n".encode()
    )
    stream = sock.makefile("rb")
    assert b"101" in stream.readline()
    while stream.readline() not in (b"\r\n", b""):
        pass
    return sock, stream


sock, stream = connect()
at = time.monotonic()
req("/hosts/" + h + "/revoke", {})
assert stream.read(1) == b"\x88"
size = stream.read(1)[0]
payload = stream.read(size)
assert int.from_bytes(payload[:2], "big") == 1008
sock.sendall(bytes([136, 130]) + b"\0" * 4 + payload[:2])
stream.close()
sock.close()
elapsed = (time.monotonic() - at) * 1000
req("/alert-rules?host=" + h, status=403)
time.sleep(0.5)
try:
    urlopen(
        Request(
            url + "/sample",
            json.dumps(
                {
                    "host": h,
                    "seq": 1,
                    "at": int(time.time()),
                    "samples": [{"source": "host", "value": 1}],
                }
            ).encode(),
            headers={"Authorization": "Bearer " + agent["monitor"]},
        ),
        timeout=4,
    )
except HTTPError as err:
    assert err.code == 401
else:
    raise AssertionError("stale monitor secret")
new = enroll(prefix + "new")
assert req("/hosts/" + h)["grp"] == prefix + "new" and new["secret"] != agent["secret"]
req("/agent/poll", {"protocol": 1}, agent["secret"], status=401)
req("/hosts/" + h, key=key, status=403)
print(
    "PASS raw WS close 1008 in ms",
    round(elapsed, 2),
    "revoked sample 401, new enrollment group, old control 401, old monitor role 403",
)
