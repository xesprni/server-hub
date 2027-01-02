"""Disposable PG18 + real payment, fulfillment, nodes and client downloads."""

from concurrent.futures import ThreadPoolExecutor
from time import sleep
from uuid import uuid4

import yaml
from isolated import local_pg
from lab import role
from group_ack_fixture import PLAN_LOCK, acknowledge, block_plan_writes, in_order
from routing_samples import bind, poll
from service_center import fixture, pull, req, sql, write

assert __debug__ and local_pg()
client, owner, smart, plain = fixture()
node = req("/api/nodes")[0]
origin = node["groups"][0]
current = "/api/node-groups/" + str(origin["id"])
subs = "/api/subscriptions"
smart_sub = int(
    next(
        row["subscription_id"]
        for row in req(f"/commerce/customers/{owner}/services")
        if row["id"] == smart
    )
)


def reveal(service):
    return client.call(
        f"/services/{service}/links/reveal",
        dict(mode="smart", expected=1),
        key=str(uuid4()),
    )["url"]


def addresses(url):
    return [p["server"] for p in yaml.safe_load(pull(url))["proxies"]]


def synced():
    return client.call(f"/services/{smart}/usage")["synced"]


original = reveal(smart)
assert addresses(original) == [node["address"]]
independent = [
    req("/subscriptions", {"name": name, "nodes": [node["id"]]})["id"]
    for name in ("one", "two")
]
a, b = independent
physical = node["id"]
path = f"{subs}/{a}/resync"
pair = dict(node_id=physical)


def pending(s):
    return physical in req("/subscriptions/" + str(s))["pending"]


acknowledge(physical)
assert synced() and not any(map(pending, [a, b, smart_sub]))
ack = sql(f"SELECT ack_at FROM nodes WHERE id={physical}")
with block_plan_writes(), ThreadPoolExecutor(8) as workers:
    results = list(workers.map(lambda _: req(path, pair), range(8)))
assert sum(not row["deduplicated"] for row in results) == 1
assert all(row["cooldown_seconds"] == 30 for row in results)
assert pending(a) and not pending(b) and not pending(smart_sub) and synced()
assert sql(f"SELECT ack_at FROM nodes WHERE id={physical}") == ack
assert (
    sql(
        f"SELECT synced=0 AND NOT credential_proofs ? '{a}' AND credential_proofs ? '{b}' FROM nodes WHERE id={physical}"
    )
    == "t"
)
acknowledge(physical)
assert req(path, pair)["deduplicated"] and not pending(a)
req(f"{subs}/{smart_sub}/resync", pair, status=403)
req(path, pair, key=role("unauthorized", ["subscriptions"]), status=403)
assert not req(f"{subs}/{b}/resync", pair)["deduplicated"]
assert not pending(a) and pending(b) and synced()
sql(
    f"UPDATE subscription_resyncs SET requested_at=now()-interval '31 seconds' WHERE subscription_id={a}"
)
queued = in_order(
    f"nodes WHERE id={physical} FOR UPDATE",
    f"subscriptions WHERE id={a}",
    lambda: req(path, pair),
)
assert not queued["deduplicated"] and pending(a) and synced()
print("PASS resync waits for the node before locking the subscription")
print(
    "PASS same physical node, isolated proofs, 8 concurrent resyncs admitted once while the routing lock was held, per-pair expiry and customer readiness"
)

foreign = req(
    "/nodes",
    dict(name="HK-Alternate", grp="different", address="192.0.2.97", port=31221),
)["id"]
target = req(
    "/api/node-groups", dict(name="Alternate", slug="replacement", member_ids=[foreign])
)
req(path, dict(node_id=foreign), status=404)
purchase = f"SELECT snapshot FROM portal.customer_services WHERE id='{smart}'"
before = sql(purchase)
items = req("/commerce/products")["items"]
sale = next(item for item in items if item["product"]["routing_id"])
assert len(items) == 4
assert len(req(subs + "/options")["offers"]) == 4
product = f"portal.products WHERE id='{sale['id']}'"
in_order(
    PLAN_LOCK,
    product,
    lambda: req(current, dict(migrate_to_group_id=target["id"]), method="DELETE"),
)
print("PASS group migration waits for routing before locking the product")
assert sql(purchase) == before and addresses(original) == ["192.0.2.97"]
assert all(
    x["routing_revision"] is None
    and x["product"]["routing_id"] is None
    and not x["listed"]
    and x["product"]["group_code"] == "replacement"
    for x in req("/commerce/products")["items"]
)
assert not req(subs + "/options")["offers"]
print(
    "PASS cross-business migration preserves the original merged URL and immutable customer snapshot, no stale checkout binding"
)


def create_plan():
    prior = next(
        x
        for x in req("/routing/sources")["items"]
        if x["origin"]["repo"] == "fixture/three"
    )
    v = req(
        "/routing/sources/validate",
        dict(
            name="Replacement rules",
            group="replacement",
            origin=prior["origin"],
            intervalHours=0,
        ),
    )
    verify = poll(lambda: req("/routing/validation/" + str(v["id"])))
    assert verify["state"] != "failed"
    source = req("/routing/sources", {"validation": v["id"]})
    payload = dict(
        group="replacement",
        name="New smart offer",
        enabled=True,
        spec=dict(
            mode="manual",
            client="mihomo",
            terminal="Final",
            sources=[bind(source, "DIRECT")],
            node_group_ids=[target["id"]],
            rules=[],
        ),
    )
    preview = req("/routing/preview", dict(payload, kind="plan"))
    assert preview["valid"]
    return req("/routing/plans", dict(payload, versions=preview["versions"]))


def purchase_new():
    plan = create_plan()
    path = "products/" + sale["id"]
    item = next(x for x in req("/commerce/products")["items"] if x["id"] == sale["id"])
    data = dict(item["product"], routing_id=plan["id"])
    updated = in_order(
        PLAN_LOCK,
        product,
        lambda: write(
            path, dict(expected=item["revision"], product=data), method="PUT"
        ),
    )
    in_order(
        PLAN_LOCK,
        product,
        lambda: write(
            path + "/visibility", dict(expected=updated["revision"], listed=True)
        ),
    )
    print(
        "PASS product edit and publication wait for routing before locking the product"
    )
    offers = req(subs + "/options")["offers"]
    assert (
        len(offers) == 1
        and offers[0]["plan"] == plan["id"]
        and offers[0]["group"] == target["id"]
    )
    p = next(x for x in client.call("/products") if x["routing"])
    price = p["prices"][0]
    order = client.call(
        "/orders",
        dict(
            kind="purchase",
            sku_id=price["id"],
            revision=p["revision"],
            quantity=1,
            expected_total=price["minor"],
            wallet=price["minor"],
            channel="balance",
        ),
        key=str(uuid4()),
    )["id"]
    for _ in range(80):
        service = next(
            (s for s in client.call("/services") if s["order_id"] == order), None
        )
        if service:
            break
        sleep(0.15)
    assert service and service["status"] == "active"
    fresh = reveal(service["id"])
    assert addresses(fresh) == ["192.0.2.97"] and addresses(original) == ["192.0.2.97"]
    assert sql(purchase) == before
    print(
        "PASS operator reconfirmed a valid plan, republished offer, new paid order fulfilled, both merged downloads returned HTTP 200"
    )
    return fresh, service["id"]


second_url, second_id = purchase_new()

# Revision-only invalidation: this offer stays on the same commercial group.
# The plan changes because a different roster in its scope was migrated.
root = "/api/node-groups"
scope = req(root, dict(slug="subscope", name="Scope", member_ids=[foreign]))
retained = next(x for x in req("/routing/plans") if x["name"] == "New smart offer")
extra = dict(
    name="Separate revision",
    group=retained["group"],
    spec=dict(retained["spec"], node_group_ids=[scope["id"]]),
)
review = req("/routing/preview", dict(extra, kind="plan"))
assert review["valid"]
scoped = req("/routing/plans", dict(extra, versions=review["versions"]))
spare = next(item for item in req("/commerce/products")["items"] if not item["listed"])
entry = "products/" + spare["id"]
revision = write(
    entry,
    dict(
        product=dict(spare["product"], routing_id=scoped["id"]),
        expected=spare["revision"],
    ),
    method="PUT",
)
write(entry + "/visibility", dict(expected=revision["revision"], listed=True))
assert len(req(subs + "/options")["offers"]) == 2
req(
    root + "/" + str(scope["id"]),
    dict(migrate_to_group_id=target["id"]),
    method="DELETE",
)
after = next(
    item for item in req("/commerce/products")["items"] if item["id"] == spare["id"]
)
assert after["product"]["group_code"] == "replacement"
assert (
    not after["listed"]
    and after["product"]["routing_id"] is None
    and after["routing_revision"] is None
)
available = req(subs + "/options")["offers"]
assert len(available) == 1 and available[0]["plan"] == retained["id"]
assert addresses(original) == ["192.0.2.97"]
print(
    "PASS same-group stale routing revision cleared, unaffected offer and prior merged link preserved"
)

# Both the purchased roster and its plan scope move together. No change to
# the client's frozen order or credential is needed to follow an atomic move.
last_node = req(
    "/nodes",
    dict(
        name="JP-Replacement", grp="second-physical", address="192.0.2.114", port=31289
    ),
)["id"]
last_group = req(
    root, dict(slug="moved-again", name="Reconfirmed target", member_ids=[last_node])
)
frozen = sql(f"SELECT snapshot FROM portal.customer_services WHERE id='{second_id}'")
req(
    root + "/" + str(target["id"]),
    dict(migrate_to_group_id=last_group["id"]),
    method="DELETE",
)
assert (
    sql(f"SELECT snapshot FROM portal.customer_services WHERE id='{second_id}'")
    == frozen
)
assert addresses(second_url) == ["192.0.2.114"]
assert addresses(original) == ["192.0.2.114"]
print(
    "PASS signed merged links follow the second move including a plan-level roster scope"
)

assert client.call(f"/services/{second_id}/usage")["route"] == "mihomo"
# A normal edit must not acquire the roster-move exception or silently
# reinterpret the customer's original contract.
edited = next(x for x in req("/routing/plans") if x["id"] == retained["id"])
edited["name"] = "Manual change"
review = req("/routing/preview", dict(edited, kind="plan"))
assert review["valid"]
req(
    "/routing/plans/" + str(edited["id"]),
    dict(edited, versions=review["versions"]),
    method="PATCH",
)
pull(second_url, 404)
assert not client.call(f"/services/{second_id}/usage")["route"]
assert addresses(original) == ["192.0.2.114"]
print(
    "PASS unreconfirmed normal revision rejected, unrelated plan and service unchanged"
)
