"""Use only after tests/portal_db.py against disposable P1 services."""

import json, secrets, sys
from urllib.request import Request
from urllib.error import HTTPError
from lab import req, role, prefix, admin, urlopen
from portal_auth import Browser, create, root
from portal_db import sql


def public(path, status=200):
    try:
        r = urlopen(Request(root + path), timeout=5)
    except HTTPError as err:
        r = err
    assert r.status == status
    return json.loads(r.read())


def write(path, body, key=admin, status=200, method="POST", event=None):
    return req(
        "/commerce/" + path,
        dict(body, reason="Review"),
        key,
        method,
        status,
        headers={"Idempotency-Key": event or secrets.token_hex(16)},
    )


def offer(group):
    return dict(
        slug=prefix,
        scene="daily",
        position=0,
        featured=True,
        group_code=group,
        routing_id=None,
        translations={
            "en": dict(title="Sample", description="Review"),
            "zh-CN": dict(title="样本", description="联测"),
        },
        quota_gb=250,
        period_days=30,
        devices=3,
        mbps=100,
        regions="HK",
        clients="Mihomo",
        prices=[dict(months=1, minor="199"), dict(months=12, minor="1899")],
    )


if __name__ == "__main__":
    if sys.argv[1] == "off":
        assert not req("/me")["commerce"]
        for path in ("brand", "customers", "products"):
            req("/commerce/" + path, status=403)
        print("PASS disabled feature denies even administrator")
        sys.exit(0)
    assert req("/me")["commerce"]
    viewer = role("view", ["commerce.products.read", "commerce.customers.read"])
    outsider = role("outside", ["commerce.products.read"], ["outside"])
    publisher = role("approver", ["commerce.brand.read", "commerce.brand.publish"])
    original = public("/site-config?lang=en")
    assert not {"sender", "mail", "receipt", "author", "config"} & original.keys()
    brand = req("/commerce/brand")
    v = brand["revision"]
    old = brand["history"][0]["id"]
    data = next(i["config"] for i in brand["versions"] if i["id"] == old)
    candidate = dict(data, name=prefix)
    req("/commerce/brand", key=viewer, status=403)
    write("brand/versions", dict(config=candidate, expected=v), viewer, 403)
    write(
        "brand/versions",
        dict(config=dict(data, logo="<script>"), expected=v),
        status=400,
    )
    draft = write("brand/versions", dict(config=candidate, expected=v))
    path = "brand/versions/" + draft["id"] + "/publish"
    write(path, dict(expected=v), status=403)
    assert public("/site-config?lang=en") == original
    write(path, dict(expected=v), publisher)
    assert public("/site-config?lang=en")["name"] == prefix
    write("brand/rollback", dict(expected=v + 1, revision=v, resource=old), publisher)
    assert public("/site-config?lang=en")["name"] == original["name"]
    print(
        "PASS immutable branding, two operators, private fields, rollback, action denials"
    )
    req("/nodes", dict(name=prefix, address="127.0.0.1", port=31801, grp=prefix))
    item = offer(prefix)
    for invalid in (
        dict(group_code="missing" + prefix),
        dict(routing_id=99999999),
        dict(prices=[item["prices"][0]] * 2),
        dict(prices=[dict(months=1, minor="1.5")]),
    ):
        write(
            "products",
            dict(expected=0, product=dict(item, **invalid)),
            status=404 if "routing_id" in invalid else 400,
        )
    req("/commerce/products", dict(expected=0, product=item), status=400)
    write("products", dict(expected=0, product=item), viewer, 403)
    key = secrets.token_hex(16)
    record = write("products", dict(expected=0, product=item), event=key)
    assert write("products", dict(expected=0, product=item), event=key) == record
    write(
        "products",
        dict(expected=0, product=dict(item, position=2)),
        status=409,
        event=key,
    )
    path = "products/" + record["id"]
    assert not req("/commerce/products", key=outsider)["items"]
    public("/products/" + prefix, 404)
    assert (
        sql(
            "SELECT count(*) FROM portal.live_catalog WHERE slug='" + prefix + "'",
            "portal_runtime",
        )
        == "0"
    )
    write(path + "/visibility", dict(expected=1, listed=True))
    row = public("/products/" + prefix + "?lang=zh-TW")
    assert row["resolved_locale"] == "zh-CN" and row["prices"][0]["minor"] == "199"
    assert "group_code" not in row and "routing_id" not in row
    item["prices"][0]["minor"] = "399"
    write(path, dict(product=item, expected=1), status=409, method="PUT")
    write(path, dict(product=item, expected=2), method="PUT")
    assert public("/products/" + prefix)["prices"][0]["minor"] == "399"
    write(path + "/remove", dict(expected=3), status=409)
    write(path + "/visibility", dict(expected=3, listed=False))
    public("/products/" + prefix, 404)
    write(path + "/remove", dict(expected=4))
    snapshots = [
        json.loads(row)
        for row in sql(
            f"SELECT details FROM portal.operations WHERE target='{record['id']}' ORDER BY created_at"
        ).splitlines()
    ]
    assert (
        len(snapshots) == 5
        and snapshots[0]["before"] is None
        and snapshots[-1]["after"] is None
    )
    assert snapshots[2]["before"]["prices"][0]["minor"] == "199"
    assert snapshots[2]["after"]["prices"][0]["minor"] == "399"
    print(
        "PASS group, plan, SKU, idempotency, visibility, fallback, stale edits, repricing and deletion"
    )
    b = Browser()
    user = create(b)
    id = b.call("/me")["id"]
    path = "customers/" + id
    masked = req("/commerce/" + path, key=viewer)
    assert "@" not in masked["customer"]["email"] and "password" not in str(masked)
    b.call("/auth/logout", {}, 204)
    b.context()
    b.call("/auth/login", user)
    b.context()
    history = (
        "SELECT id,xmin::text FROM portal.sessions WHERE customer_id='"
        + id
        + "' AND revoked ORDER BY id"
    )
    old = sql(history)
    assert old
    write(path + "/freeze", dict(expected=1), viewer, 403)
    write(path + "/freeze", dict(expected=1))
    assert old in sql(history).splitlines()
    b.call("/me", status=401)
    b.call("/auth/login", user, 401)
    write(path + "/unfreeze", dict(expected=2))
    b.call("/me", status=401)
    b.call("/auth/login", user)
    b.context()
    history_rows = set(sql(history).splitlines())
    write(path + "/revoke", dict(expected=3))
    assert history_rows < set(sql(history).splitlines())
    b.call("/me", status=401)
    assert (
        sql(
            "SELECT count(*) FROM portal.operations o JOIN public.audit a USING(request_id) WHERE o.target='"
            + id
            + "'"
        )
        == "3"
    )
    print("PASS customer masking, freeze, revocation, unfreeze and correlated audit")
