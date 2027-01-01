"""Real scoped operators, service changes, messages, metering and reminder replay."""

from service_center import (
    run,
    pull,
    create,
    Browser,
    uuid4,
    req,
    sql,
    ThreadPoolExecutor,
)
from commerce import write, role
import json

buyer, uid, sid, other, changed = run()
prefix = "customers/" + uid + "/"
foreign = Browser()
create(foreign)
fid = foreign.call("/me")["id"]


def inbox(f="all", offset=0):
    return buyer.call("/inbox?filter=" + f + "&offset=" + str(offset))


def post(s, code=200):
    return buyer.call(s, {}, code, key=str(uuid4()))


def usage():
    return buyer.call("/services/" + sid + "/usage")


def parallel(job):
    with ThreadPoolExecutor(max_workers=4) as pool:
        return list(pool.map(lambda _: job(), range(4)))


def count(t):
    return sql(
        f"SELECT count(*) FROM portal.inbox_items WHERE customer_id='{uid}' AND template='{t}'"
    )


lang = ["zh-CN", "zh-TW", "en", "ja", "ko", "ru"]
copy = {l: dict(title=l + " title", body=l + " body") for l in lang}
assert count("access_rotate") == count("access_reset") == "1"
assert count("paid") == count("fulfilled") == "2"
assert inbox()["unread"] == 6 and not foreign.call("/inbox")["items"]
mid = inbox()["items"][0]["id"]
foreign.call("/inbox/" + mid + "/read", {}, 404, key=str(uuid4()))
parallel(lambda: post("/inbox/" + mid + "/read"))
assert inbox()["unread"] == 5
post("/inbox/read-all")
assert not inbox("unread")["items"]
print("PASS service events, read race and customer isolation", flush=True)
restricted = role("catalog", ["commerce.products.read", "commerce.customers.read"])
write("announcements", dict(expected=0, translations=copy), restricted, 403)
write("announcements", dict(expected=0, translations={}), status=400)
write(
    "announcements",
    dict(expected=0, translations={**copy, "en": dict(title="<script>", body="test")}),
    status=400,
)
body = {**copy, "en": dict(title="One", body="  First\r\nSecond\rThird  ")}
a = write(
    "announcements?resource=" + str(uuid4()),
    dict(expected=0, translations=body, resource=str(uuid4())),
)
assert (
    req("/commerce/announcements")[0]["translations"]["en"]["body"]
    == "First\nSecond\nThird"
)
assert (
    sql(
        f"SELECT target FROM public.audit WHERE action='commerce.products.announce' AND result=200 ORDER BY id DESC LIMIT 1"
    )
    == a["id"]
)
write(
    "announcements", dict(resource=a["id"], expected=1, translations=copy), status=409
)
write(
    "announcements",
    dict(expected=0, translations={**copy, "en": dict(title="test", body="x\n\ty")}),
    status=400,
)
path = "announcements/" + a["id"]
write(path, dict(expected=1, translations=copy), method="PUT")
assert inbox()["unread"] == 0
key = str(uuid4())
for _ in range(2):
    write(path + "/publish", dict(expected=2), event=key)
assert inbox()["unread"] == 1 and foreign.call("/inbox")["unread"] == 1
write(path + "/withdraw", dict(expected=3))
assert inbox()["unread"] == 0 and foreign.call("/inbox")["unread"] == 0
expected = buyer.call("/me")["revision"]
for action in [
    "javascript:alert(1)",
    "//example.invalid",
    "%2f%2fexample.invalid",
    "/services/" + sid,
]:
    write(
        prefix + "notify",
        dict(action=action, expected=expected, translations=copy),
        status=400,
    )
write(
    "customers/" + fid + "/notify",
    dict(
        expected=foreign.call("/me")["revision"],
        action="service",
        target_id=sid,
        translations=copy,
    ),
    status=404,
)
for i in range(22):
    write(
        prefix + "notify",
        dict(expected=expected, action="renew", target_id=sid, translations=copy),
    )
assert (
    len(inbox("system")["items"]) == 20
    and len(inbox("system", 20)["items"]) == 2
    and inbox()["unread"] == 22
)
assert foreign.call("/inbox")["unread"] == 0
print(
    "PASS six-language editorial lifecycle, audience, idempotency, pagination, unsafe destinations refused",
    flush=True,
)
req("/commerce/" + prefix + "services", key=restricted, status=403)
scoped = role(
    "wrong",
    [
        "commerce.customers.read",
        "commerce.customers.services.read",
        "commerce.customers.pause",
    ],
    ["other"],
)
assert not req("/commerce/" + prefix + "services", key=scoped)
row = next(s for s in req("/commerce/" + prefix + "services") if s["id"] == sid)
sub = row["subscription_id"]
assert req("/commerce/subscriptions/" + sub)["customer_id"] == uid
cmd = dict(expected=usage()["access_version"], service_id=sid)
write(prefix + "pause", cmd, scoped, 404)
write(prefix + "pause", cmd)
assert usage()["status"] == "paused"
pull(changed["url"], 404)
buyer.call(
    "/services/" + sid + "/links/reveal",
    dict(expected=5, mode="nodes"),
    409,
    key=str(uuid4()),
)
write(prefix + "restore", cmd, status=409)
write(prefix + "restore", dict(cmd, expected=5))
assert usage()["status"] == "active"
pull(changed["url"])
sql(f"UPDATE public.subscriptions SET quota=0 WHERE id={sub}")
assert usage()["quota"] == "0" and not usage()["over"]
sql(f"""UPDATE public.subscriptions SET quota=50 WHERE id={sub};
WITH rec AS (INSERT INTO public.reports(node,event,at,received,digest)
SELECT id,gen_random_uuid()::text,extract(epoch FROM now())::bigint,extract(epoch FROM now())::bigint,repeat('a',64) FROM public.nodes LIMIT 1 RETURNING id)
INSERT INTO public.usage SELECT id,{sub},30,20 FROM rec;
UPDATE portal.customer_services SET expires_at=now()+interval '1 day',remind_at=now() WHERE id='{sid}'""")
assert usage()["status"] == "over" and usage()["used"] == "50"
pull(changed["url"], 404)
for _ in range(2):
    sql(f"UPDATE portal.customer_services SET remind_at=now() WHERE id='{sid}'")
    parallel(lambda: sql("SELECT portal.remind_services()", "hub_fulfill"))
assert count("soon") == count("over") == "1"

# Put real service decisions between two reminder runs. Ordering and
# pagination must cross category boundaries, even on the second page.
for i in range(20):
    action = "restore" if i % 2 else "pause"
    write(prefix + action, dict(service_id=other, expected=1 + i))
sql(
    f"UPDATE portal.customer_services SET expires_at=now()+interval '2 days',remind_at=now() WHERE id='{sid}'"
)
sql("SELECT portal.remind_services()", "hub_fulfill")
pages = [inbox("alerts", offset) for offset in [0, 20, 40]]
assert [len(page["items"]) for page in pages] == [20, 7, 0]
assert all(
    page["total"] == 27 and page["unread"] == inbox()["unread"] for page in pages
)
for page in pages[:2]:
    assert {m["category"] for m in page["items"]} == {"security", "expiry"}
items = pages[0]["items"] + pages[1]["items"]
expected_ids = sql(f"""SELECT id FROM portal.inbox_items WHERE customer_id='{uid}'
    AND category IN ('security','expiry') ORDER BY created_at DESC,id""").splitlines()
assert [m["id"] for m in items] == expected_ids and len(set(expected_ids)) == 27
assert {"access_rotate", "access_reset", "soon", "over"} <= {
    m["template"] for m in items
}
assert inbox("expiry")["total"] == 3 and inbox("security")["total"] == 24
assert foreign.call("/inbox?filter=alerts")["total"] == 0
mid = next(m["id"] for m in pages[1]["items"] if not m["read"])
foreign.call("/inbox/" + mid + "/read", {}, 404, key=str(uuid4()))
parallel(lambda: post("/inbox/" + mid + "/read"))
after = inbox("alerts", 20)
assert after["unread"] == pages[1]["unread"] - 1 and after["total"] == 27
assert next(m for m in after["items"] if m["id"] == mid)["read"]
assert inbox("unread")["total"] == after["unread"]
post("/inbox/read-all")
assert inbox("alerts")["total"] == 27 and inbox("alerts")["unread"] == 0
assert inbox("unread")["total"] == 0
print(
    "PASS merged expiry and security, two mixed pages 20 + 7, stable IDs, ownership and concurrent reads",
    flush=True,
)
sql(f"UPDATE portal.customer_services SET active=false,paused=true WHERE id='{sid}'")
write(prefix + "restore", dict(cmd, expected=6), status=409)
print(
    "PASS scoped pause and restore, no resurrection, unlimited and exhausted usage, reminder deduplication",
    flush=True,
)
sql(
    f"UPDATE portal.shop_requests SET created_at=now()-interval '2 minutes' WHERE customer_id='{uid}'"
)
version = buyer.call("/services/" + other + "/usage")["access_version"]
assert version == 21
for i in range(12):
    buyer.call(
        "/services/" + other + "/links/reveal",
        dict(expected=version if i == 0 else version + 1, mode="nodes"),
        key=str(uuid4()),
    )
buyer.call(
    "/services/" + other + "/links/reveal",
    dict(expected=version + 1, mode="nodes"),
    429,
    key=str(uuid4()),
)
print("PASS per-customer write budget")

audit = sql("""SELECT action,details FROM portal.operations WHERE action IN
 ('commerce.customers.notify','commerce.products.broadcast','commerce.products.withdraw',
 'commerce.products.announce','commerce.customers.pause','commerce.customers.restore')""").splitlines()
seen = set()
for row in audit:
    action, data = row.split("|", 1)
    seen.add(action)
    fields = json.loads(data)
    assert set(fields) <= {
        "expected",
        "resource",
        "revision",
        "version",
        "target_id",
        "service_id",
        "action",
        "locales",
        "published",
        "audience",
        "paused",
    }
    assert (
        fields["resource"] and isinstance(fields["expected"], int) and len(fields) >= 3
    )
assert len(seen) == 6
print(
    "PASS six scoped audit contexts, generated public target, create identity stripped and multiline normalization"
)
