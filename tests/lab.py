"""Run with an isolated Hub only. Never use a production key."""

import json
import os
import pathlib
import re
import secrets
import time
from urllib.error import HTTPError
from urllib.request import HTTPRedirectHandler, Request, build_opener, ProxyHandler


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


urlopen = build_opener(ProxyHandler({}), NoRedirect).open

root = pathlib.Path(__file__).resolve().parents[1]
hub = os.environ.get("TEST_HUB", "http://127.0.0.1:19818")

if not re.fullmatch(r"http://127\.0\.0\.1:[0-9]{2,5}", hub):
    raise RuntimeError("isolated loopback Hub required")
if not __debug__:
    raise RuntimeError("assertions are required in integration tests")
for key in ["MONITOR_URL", "CONSOLE_ORIGIN", "TEST_EDGE"]:
    if os.getenv(key) and not re.fullmatch(
        r"http://127\.0\.0\.1:\d{2,5}", os.environ[key]
    ):
        raise RuntimeError("loopback only")
admin = os.environ["BOOTSTRAP_KEY"]
work = root / ".local" / "lab" / secrets.token_hex(5)
work.mkdir(parents=True, mode=0o700)
prefix = "t" + work.name


def req(path, data=None, key=admin, method=None, status=200, headers=None, raw=False):
    h = {"Content-Type": "application/json"}
    if key:
        h["Authorization"] = "Bearer " + key
    h.update(headers or {})
    request = Request(
        hub + path,
        None if data is None else json.dumps(data).encode(),
        h,
        method=method,
    )
    try:
        r = urlopen(request, timeout=16)
    except HTTPError as e:
        r = e
    body = r.read()
    assert r.status == status, (
        path.split("/")[1],
        r.status,
        status,
        body[:80] if r.status >= 400 else "",
    )
    if status == 200:
        assert (
            "no-cache" if path.startswith("/subscribe/") else "no-store"
        ) in r.headers["Cache-Control"]
    if status != 200 or raw:
        return body
    return json.loads(body)


def role(name, perms, groups=None, scope=""):
    name = prefix + name
    req("/roles", {"name": name, "permissions": perms, "groups": groups or [prefix]})
    return req("/grants", {"name": name, "role": name, "scope": scope})["key"]


def agent(host, group, caps):
    k = req("/enrollments", {"host": host, "group": group})["enrollment"]
    v = {
        "protocol": 1,
        "version": "1.0",
        "os": "linux",
        "arch": "aarch64",
        "caps": caps,
    }
    conf = req("/agent/register", v, k)
    req("/agent/register", v, k, status=401)
    return conf["secret"]


def task(host, op, args=None, service="", key=admin):
    url = req(
        f"/hosts/{host}/tasks", {"op": op, "service": service, "args": args or {}}, key
    )["url"]
    for _ in range(50):
        r = req(url, key=key)
        if r["state"] not in ("sent", "queued"):
            return r
        time.sleep(0.25)
    raise RuntimeError("receipt timeout")


def adopt(host, service):
    data = req(f"/instances/{service}/adoption-preview", {"host": host})
    req(
        f"/instances/{service}/adoptions",
        {"host": host, "adopted": True, "fingerprint": data["fingerprint"]},
    )
