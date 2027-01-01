"""Signed synthetic notification vectors against the isolated callback listener."""

import base64
import hashlib
import http.client
import json
import os
import secrets
import time
from urllib.parse import urlsplit
from commerce import req, write
from portal_db import sql


def verify_hooks(order, ready, combo, send, done):
    endpoint = urlsplit(os.environ["HOOK_URL"])
    assert endpoint.hostname == "127.0.0.1" and endpoint.port
    ch = next(c for c in req("/commerce/channels") if c["kind"] == "crypto")
    assert ch["environment"] == "sandbox"
    args = dict(
        kind="crypto",
        environment="sandbox",
        merchant="test-rotated",
        enabled=True,
        settings=ch["settings"],
        expected=ch["version"],
    )
    write("channels", args, status=400)
    secret = secrets.token_hex(32)
    write("channels", dict(args, credential=secret), status=400)
    cid = write("channels", dict(args, credential=secret, verifier=secret))["id"]
    oid = order(combo)
    ready(oid)
    remote = sql(
        f"SELECT external_id FROM portal.payment_intents WHERE order_id='{oid}'"
    )
    body = dict(uuid=remote, convert=dict(to_currency="USD", memo=["test/1", "支付"]))
    packed = (
        json.dumps(body, ensure_ascii=False, separators=(",", ":"))
        .replace("/", r"\/")
        .encode()
    )
    signed = hashlib.md5(base64.b64encode(packed) + secret.encode()).hexdigest()
    doc = dict(**body, sign=signed)

    def hook(data, expected, markers=(), stall=False):
        c = http.client.HTTPConnection(endpoint.hostname, endpoint.port, timeout=22)
        raw = data.encode()
        c.putrequest("POST", "/webhooks/" + cid)
        c.putheader("Content-Length", str(len(raw) + int(stall)))
        for value in markers:
            c.putheader("X-Test-Notification", value)
        c.endheaders(raw)
        r = c.getresponse()
        assert r.status == expected, r.status
        r.read()
        c.close()

    hook(json.dumps(doc), 403, ["false", "true"])
    hook(json.dumps(doc).replace("test/1", "test/2"), 403)
    hook(json.dumps(doc), 204, ["false"])
    hook(json.dumps(doc, ensure_ascii=False, indent=2).replace("/", r"\/"), 204)
    digest = hashlib.sha256(packed).hexdigest()
    assert (
        sql(
            f"SELECT count(*) FROM portal.payment_webhook_events WHERE channel_id='{cid}' AND event_id=digest AND digest='{digest}'"
        )
        == "1"
    )
    send("/orders/" + oid + "/cancel", {})
    done(oid, "canceled")
    start = time.monotonic()
    hook("{}", 408, stall=True)
    assert 14 <= time.monotonic() - start < 22
    print(
        "PASS merchant rekey, duplicate test markers, nested signatures, canonical database replay and stalled callback timeout",
        flush=True,
    )
