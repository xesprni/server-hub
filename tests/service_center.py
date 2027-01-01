"""No live merchant, public endpoint, subscription material or browser persistence."""

import os, time, json, re
from uuid import uuid4
from concurrent.futures import ThreadPoolExecutor
from shop_fixture import catalog
from commerce import write, req
from lab import hub, urlopen, Request, HTTPError
from portal_db import sql
from portal_auth import Browser, create
import routing_samples


def fixture():
    assert os.environ["TEST_SHOP"] == "disposable"
    catalog()
    c = Browser()
    create(c)
    uid = c.call("/me")["id"]
    write(
        "customers/" + uid + "/adjust",
        dict(direction="credit", expected=0, minor="9000"),
    )
    services = []
    for smart in [True, False]:
        p = next(x for x in c.call("/products") if x["routing"] == smart)
        sku = p["prices"][0]
        oid = c.call(
            "/orders",
            dict(
                kind="purchase",
                sku_id=sku["id"],
                revision=p["revision"],
                quantity=1,
                expected_total=sku["minor"],
                wallet=sku["minor"],
                channel="balance",
            ),
            key=str(uuid4()),
        )["id"]
        for _ in range(60):
            rows = c.call("/services")
            item = next((s for s in rows if s["order_id"] == oid), None)
            if item:
                break
            time.sleep(0.15)
        assert (
            item
            and item["used"] == "0"
            and item["reset_at"]
            and item["status"] == "active"
        )
        services.append(item["id"])
    return c, uid, *services


def pull(url, status=200):
    assert url.startswith(hub + "/")
    try:
        r = urlopen(Request(url), timeout=5)
    except HTTPError as e:
        r = e
    assert r.headers["Referrer-Policy"] == "no-referrer"
    assert r.status == status, r.status
    if status == 200:
        assert "no-store" in r.headers["Cache-Control"]
    return r.read().decode()


def run():
    c, uid, sid, other = fixture()
    path = "/services/" + sid + "/"
    foreign = Browser()
    create(foreign)
    foreign.call(path + "usage", status=404)
    args = dict(mode="smart", expected=1)
    foreign.call(path + "links/reveal", args, 404, key=str(uuid4()))
    c.call(path + "links/reveal", args, 403, csrf=False, key=str(uuid4()))
    c.call("/services/" + other + "/links/reveal", args, 409, key=str(uuid4()))
    key = str(uuid4())

    def reveal(_):
        b = Browser()
        b.cookies = c.cookies.copy()
        return b.call(path + "links/reveal", args, key=key)

    with ThreadPoolExecutor(max_workers=4) as pool:
        links = list(pool.map(reveal, range(4)))
    assert len(set(x["url"] for x in links)) == 1
    result = links[0]
    assert result["version"] == 2
    smart = result["url"]
    doc = pull(smart)
    child = re.search(r'https?://[^"\s]+/routing/providers/[a-zA-Z0-9_/-]+', doc)[0]
    assert pull(child)
    if os.environ.get("MIHOMO_BINARY"):
        import tempfile, subprocess
        from pathlib import Path

        with tempfile.TemporaryDirectory() as tmp:
            f = Path(tmp) / "plan.yaml"
            f.write_text(doc)
            # Never emit command output. Even a validation failure may
            # contain generated provider URLs.
            assert (
                subprocess.run(
                    [os.environ["MIHOMO_BINARY"], "-t", "-d", tmp, "-f", str(f)],
                    capture_output=True,
                    timeout=15,
                ).returncode
                == 0
            )
        print("PASS local Mihomo validates the merged customer profile")
    plain = c.call(
        path + "links/reveal", dict(mode="nodes", expected=2), key=str(uuid4())
    )["url"]

    def password(url):
        return json.loads(pull(url + "?format=singbox"))["outbounds"][0]["password"]

    first = password(plain)
    assert first in doc
    c.call(path + "links/rotate", dict(mode="nodes", expected=2), 400, key=str(uuid4()))
    rotated = c.call(
        path + "links/rotate",
        dict(mode="nodes", confirm=True, expected=2),
        key=str(uuid4()),
    )
    for old in [smart, child, plain]:
        pull(old, 404)
    assert password(rotated["url"]) == first
    c.call(path + "links/reveal", args, 409, key=key)
    k = str(uuid4())

    def reset():
        return c.call(
            path + "credentials/reset",
            dict(mode="nodes", confirm=True, expected=3),
            key=k,
        )

    changed = reset()
    assert changed == reset() and changed["version"] == 4 and not changed["synced"]
    pull(rotated["url"], 404)
    assert password(changed["url"]) != first
    assert (
        sql(
            f"SELECT count(*) FROM portal.shop_events WHERE details->>'service'='{sid}' AND kind='access_reset'"
        )
        == "1"
    )
    assert (
        sql(
            f"SELECT count(*) FROM portal.shop_requests WHERE customer_id='{uid}' AND result::text LIKE '%://%'"
        )
        == "0"
    )
    print(
        "PASS owned dual downloads, signed child, CSRF, four-way replay, token-only and credential rotations"
    )
    return c, uid, sid, other, changed


if __name__ == "__main__":
    run()
