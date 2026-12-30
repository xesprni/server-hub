"""Exercise real subscription requests and conditional lifecycle changes without a GUI."""

import base64
import json

from e2e import prefix, req

n = req(
    "/nodes", {"name": prefix, "grp": prefix, "port": 12345, "address": "127.0.0.1"}
)
s = req("/subscriptions", {"name": "test", "nodes": [n["id"]]})


def fetch(ua, path=None, status=200):
    return req(
        path or s["link"], key=None, headers={"User-Agent": ua}, raw=True, status=status
    )


original = json.loads(fetch("sing-box/1.14.12"))["outbounds"][0]
assert json.loads(fetch("Clash.Meta/1.19.35"))["proxies"][0]["port"] == 12345
assert b"ss://" in base64.b64decode(fetch("unknown"))
req("/nodes/" + str(n["id"]), {"port": 12346}, method="PATCH")
assert json.loads(fetch("mihomo/1.19.35"))["proxies"][0]["port"] == 12346
new = req("/subscriptions/" + str(s["id"]) + "/rotate-link", {})["link"]
fetch("sing-box", status=404)
assert (
    json.loads(fetch("sing-box", new))["outbounds"][0]["password"]
    == original["password"]
)
req("/subscriptions/" + str(s["id"]) + "/rotate-credential", {})
assert (
    json.loads(fetch("sing-box", new))["outbounds"][0]["password"]
    != original["password"]
)
req("/subscriptions/" + str(s["id"]), {"enabled": False}, method="PATCH")
fetch("sing-box", new, 404)
print(
    "PASS UA selection, refresh, old link denied, independent credential rotation, disable"
)
