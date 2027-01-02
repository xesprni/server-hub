"""Real fulfillment, immutable order identity and movable group bindings."""

from uuid import uuid4
import json
from service_center import fixture, pull, req, sql
from isolated import local_pg

assert __debug__ and local_pg()
client, uid, smart, plain = fixture()
root = "/api/node-groups"
node = req("/api/nodes")[0]
original = node["groups"][0]
group_url = root + "/" + str(original["id"])
replacement = req(
    root, {"name": "Replacement", "slug": "replacement", "member_ids": [node["id"]]}
)
snapshot = "SELECT id,customer_id,subscription_id,snapshot FROM portal.customer_services ORDER BY id"
before = sql(snapshot)
assert len(before.splitlines()) == 2
refs = json.loads(req(group_url, {}, method="DELETE", status=409))["references"]
assert len(refs["subscriptions"]) == 2 and len(refs["commerce_plans"]) == 4
address = client.call(
    "/services/" + plain + "/links/reveal",
    dict(mode="nodes", expected=1),
    key=str(uuid4()),
)["url"]
assert pull(address)
req(group_url, dict(migrate_to_group_id=replacement["id"]), method="DELETE")
assert sql(snapshot) == before and pull(address)
assert all(
    row["customer_id"] == uid
    and row["managed"]
    and row["node_group_ids"] == [replacement["id"]]
    for row in req("/api/subscriptions")
)
assert len(client.call("/services")) == 2
for sub in req("/api/subscriptions"):
    path = "/api/subscriptions/" + str(sub["id"])
    req(path + "/delivery?mode=nodes_only&reveal=true", status=404)
    req(path, dict(display_name="bypass"), method="PATCH", status=403)
req(root + "/" + str(replacement["id"]), dict(force_unbind=True), method="DELETE")
assert sql(snapshot) == before
pull(address, 404)
assert len(client.call("/services")) == 2
print(
    "PASS two managed services and four commercial references, transfer and unbind, immutable purchases and denied operator credentials"
)
