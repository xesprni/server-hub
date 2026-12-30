"""Real loopback requests. Observe the persisted ordering under two concurrent writers."""

import concurrent.futures, os, time, subprocess, json
from e2e import req, hub, prefix, work, urlopen, Request, HTTPError

from isolated import local_pg

local_pg()
db = os.environ["LAB_DB"]
assert db.startswith("hub-lab-layer-")


def scalar(sql):
    return subprocess.check_output(
        [
            "docker",
            "--context",
            os.environ.get("LAB_CONTEXT", "desktop-linux"),
            "exec",
            db,
            "psql",
            "-U",
            "postgres",
            "-d",
            "hub",
            "-XAtc",
            sql,
        ],
        text=True,
    ).strip()


nodes = [
    req(
        "/nodes",
        {"name": prefix + str(i), "grp": prefix, "port": 9000 + i, "address": "::1"},
    )
    for i in range(2)
]
n = nodes[0]
s = req(
    "/subscriptions", {"name": prefix, "nodes": [v["id"] for v in nodes], "period": 60}
)
path = "/subscriptions/" + str(s["id"])


def charge(i):
    return req(
        "/api/server/report",
        {
            "node_id": n["id"],
            "token": n["key"],
            "at": int(time.time()) + (20 if i % 2 else -20),
            "event": "bill" + str(i),
            "traffic": {str(s["id"]): [1, 2]},
        },
        None,
    )


for i in range(2):
    charge(i)
assert req(path)["up"] == 2
with concurrent.futures.ThreadPoolExecutor(max_workers=10) as pool:
    list(
        pool.map(
            lambda i: charge(i) if i % 7 else req(path + "/reset", {}), range(2, 72)
        )
    )
total = req("/traffic?subscription=" + str(s["id"]))[0]["total"]
current = req(path)
assert (
    int(scalar(f"SELECT sum(previous) FROM resets WHERE subscription={s['id']}"))
    + current["up"]
    + current["down"]
    == total
)
assert (
    int(
        scalar(
            f"SELECT count(*) FROM reports WHERE node={n['id']} AND billed_at<>received"
        )
    )
    == 0
)
print("PASS reset/charge concurrency, 10 writers, skew +/-20s, historical bytes", total)
url = hub + s["link"]
with urlopen(
    Request(
        url, headers={"Origin": "https://client.invalid", "User-Agent": "Stash/2 Clash"}
    )
) as r:
    etag = r.headers["etag"]
    assert (
        len(json.load(r)["proxy-groups"][0]["proxies"]) == 2
        and "no-cache" in r.headers["Cache-Control"]
    )


def conditional(expected):
    try:
        r = urlopen(
            Request(url, headers={"If-None-Match": etag, "User-Agent": "Stash/2 Clash"})
        )
    except HTTPError as e:
        r = e
    assert r.status == expected, r.status


conditional(304)
assert req(s["link"] + "?format=quantumultx", raw=True).startswith(
    b"shadowsocks=[::1]:"
)
for fmt in ["clash", "clashmeta", "stash", "singbox"]:
    config = work / fmt
    config.write_bytes(req(s["link"] + "?format=" + fmt, key=None, raw=True))
    cmd = (
        [os.environ["SINGBOX"], "check", "-c", str(config)]
        if fmt == "singbox"
        else [os.environ["MIHOMO"], "-d", str(work), "-t", "-f", str(config)]
    )
    subprocess.run(cmd, cwd=work, check=True, timeout=12, capture_output=True)
req(path + "/rotate-credential", {})
conditional(200)
req(path, {"enabled": False}, method="PATCH")
conditional(404)
print(
    "PASS authorization before conditional 304, 200 on change, 404 on disable, third party origin, raw QuantumultX, IPv6, mihomo x3 and sing-box check"
)

scalar(
    f"INSERT INTO quota_events(subscription,period_start,reset_report,at,used) VALUES({s['id']},0,0,{int(time.time())},99999999999999999999)"
)
assert (
    next(e for e in req("/quota-events") if e["subscription"] == s["id"])["used"]
    == 2**63 - 1
)
print("PASS quota used over i64 projected as maximum, not null")
