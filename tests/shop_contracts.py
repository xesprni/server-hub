"""Run against a disposable isolated shop with signed sandbox channels and workers."""

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
from time import sleep
import secrets, os
from portal_auth import Browser, create
from shop_fixture import configure, finance_roles
from portal_db import sql
from shop_delivery import test_rollback
from commerce import req, write, role

assert os.environ.get("TEST_SHOP") == "disposable"
configure()
staff = finance_roles()
maker, checker = staff["maker"], staff["checker"]
buyer = Browser()
create(buyer)
foreign = Browser()
create(foreign)
user = buyer.call("/me")["id"]
orig = "/orders/"


def send(path, body, status=200, key=None, **kw):
    return buyer.call(path, body, status, key=key or str(uuid4()), **kw)


def order(args):
    return send("/orders", args)["id"]


def wait(oid, filter_fn):
    for _ in range(120):
        value = buyer.call(orig + oid)
        if filter_fn(value):
            return value
        sleep(0.12)
    raise AssertionError(
        (value["status"], value["payment"], value["job"], value["note"])
    )


def ready(oid):
    return wait(oid, lambda o: o["payment"] == "pending")


def done(oid, status="fulfilled"):
    return wait(oid, lambda o: o["status"] == status)


def simulate(oid, scenario):
    return send(orig + oid + "/resume", dict(scenario=scenario))


def wallet():
    w = buyer.call("/wallet")
    return int(w["available"]), int(w["held"])


def topup(minor, via):
    return dict(
        kind="topup",
        minor=str(minor),
        wallet="0",
        expected_total=str(minor),
        channel=via,
    )


def parallel(*jobs):
    with ThreadPoolExecutor(max_workers=8) as pool:
        return [r.result() for r in [pool.submit(j) for j in jobs]]


def admin_order(oid):
    return req("/commerce/orders/" + oid)


def adjust(n, direction="credit", **kw):
    return write(
        "customers/" + user + "/adjust",
        dict(expected=0, direction=direction, minor=str(n)),
        **kw,
    )


def refund(oid, n, status=200):
    return write(
        "orders/" + oid + "/refund",
        dict(expected=admin_order(oid)["revision"], minor=str(n)),
        status=status,
    )


def proposal(oid, txid):
    info = admin_order(oid)
    return write(
        "wise/" + oid + "/propose",
        dict(
            expected=info["revision"],
            reference=info["reference"],
            transaction_id=txid,
            evidence="verified statement",
            minor=info["external"],
            currency="USD",
            recipient=info["recipient"],
        ),
        maker,
    )["operation_id"]


def receipt_count(oid):
    return sql(f"SELECT count(*) FROM portal.receipts WHERE order_id='{oid}'")


product = next(row for row in buyer.call("/products") if row["routing"])
price = product["prices"][0]
sku = price["id"]
cost = int(price["minor"])
single = dict(
    kind="purchase",
    sku_id=sku,
    revision=product["revision"],
    quantity=1,
    expected_total=str(cost),
    wallet=str(cost),
    channel="balance",
)
combo = dict(
    single, channel="crypto", asset="USDT", network="TRC20", wallet=str(cost // 3)
)

# RBAC failures must leave no financial mutations.
restricted = role(
    "restricted",
    ["commerce.wallet.adjust", "commerce.customers.read", "commerce.orders.read"],
    ["elsewhere"],
)
req("/commerce/channels", key=restricted, status=403)
adjust(8, key=restricted, status=403)
assert wallet() == (0, 0)
send("/orders", single, 409)
send("/orders", dict(single, customer_id=user), 400)
send("/orders", dict(single, quantity=0), 400)
send("/orders", dict(single, currency="EUR"), 400)
send("/orders", dict(single, revision=0), 409)
send("/orders", dict(single, expected_total="0"), 400)
send("/orders", dict(single, expected_total=str(cost + 1)), 409)
send("/orders", dict(combo, network="Bitcoin"), 400)
send("/orders", dict(topup(100, "balance"), wallet="100"), 400)
send(
    "/orders",
    dict(
        topup(10, "stripe"),
        minor="9223372036854775808",
        expected_total="9223372036854775808",
    ),
    400,
)
buyer.call("/orders", single, 400)
send("/orders", single, 403, csrf=False)
print(
    "PASS actor, currency, quantity, stale price, chain, top-up loop and CSRF boundaries",
    flush=True,
)

event = secrets.token_hex(12)
adjust(cost, event=event)
adjust(cost, event=event)
assert wallet() == (cost, 0)
race = parallel(*[lambda: send("/orders", single, (200, 409)) for _ in range(6)])
assert sum("id" in r for r in race) == 1
paid = next(r["id"] for r in race if "id" in r)
assert wallet() == (0, 0)
done(paid)
foreign.call(orig + paid, None, 404)
foreign.call(orig + paid + "/cancel", {}, 404, key=str(uuid4()))
req("/commerce/orders/" + paid, key=restricted, status=404)
assert not req("/commerce/orders", key=restricted)
print(
    "PASS six-way spend, retry-safe adjustment, owner and group isolation", flush=True
)

key = str(uuid4())
args = topup(cost * 4, "stripe")
results = parallel(*[lambda: send("/orders", args, key=key) for _ in range(5)])
assert len({r["id"] for r in results}) == 1
oid = results[0]["id"]
send("/orders", topup(1, "stripe"), 409, key=key)
ready(oid)
simulate(oid, "tamper")
wait(oid, lambda o: o["note"] == "invalid_signature")
assert wallet() == (0, 0) and receipt_count(oid) == "0"
assert "top" in buyer.call(orig + oid)["terms"]["en"].lower()
simulate(oid, "replay")
done(oid)
simulate(oid, "replay")
sleep(1)
assert receipt_count(oid) == "1" and wallet() == (cost * 4, 0)
assert (
    sql(f"SELECT count(*) FROM portal.fulfillment_jobs WHERE order_id='{oid}'") == "0"
)
print(
    "PASS concurrent idempotency, changed-payload conflict, signed event replay and tamper",
    flush=True,
)

before = wallet()
# Crypto can only return the full external share. Exercise the same mixed
# order on Stripe below for repeatable partial refunds and the final cent.
crypto_order = order(combo)
ready(crypto_order)
simulate(crypto_order, "success")
done(crypto_order)
refund(crypto_order, 1, 409)
assert admin_order(crypto_order)["refunds"] == []
refund(crypto_order, cost)
done(crypto_order, "refunded")
assert wallet() == before
for action, outcome in [
    ("timeout", "expired"),
    ("failure", "failed"),
    ("cancel", "canceled"),
]:
    oid = order(combo)
    ready(oid)
    assert wallet()[1] == cost // 3
    if action == "cancel":
        send(orig + oid + "/cancel", {})
    else:
        simulate(oid, action)
    done(oid, outcome)
    assert wallet() == before
    simulate(oid, "success")
    sleep(0.75)
    assert receipt_count(oid) == "0" and wallet() == before
oid = order(combo)
ready(oid)
sql(
    f"UPDATE portal.payment_intents SET quote_until=now()-interval '1 second' WHERE order_id='{oid}'"
)
done(oid, "expired")
assert wallet() == before
for scenario in ["wrong_chain", "short", "late"]:
    oid = order(dict(combo, wallet="0"))
    ready(oid)
    simulate(oid, scenario)
    done(oid, "review")
    assert receipt_count(oid) == "0"
print(
    "PASS cancellation, timeout watchdog, failure, late settlement, network and amount mismatches",
    flush=True,
)

oid = order(dict(single, channel="stripe", wallet=str(cost // 3)))
ready(oid)
simulate(oid, "confirming")
done(oid, "processing")
simulate(oid, "success")
done(oid)
assert wallet() == (before[0] - cost // 3, 0)
for n in [1, cost // 2, cost - cost // 2 - 1]:
    refund(oid, n)
    info = wait(oid, lambda o: o["status"] != "refunding")
    assert int(info["wallet_refunded"]) == int(info["refunded"]) * (cost // 3) // cost
refund(oid, 1, 409)
wait(oid, lambda o: o["job"] == "done")
assert wallet() == before and info["status"] == "refunded"
assert (
    sql(
        f"SELECT count(*) FROM portal.customer_services s JOIN portal.order_items i ON i.id=s.line_id WHERE i.order_id='{oid}' AND s.active"
    )
    == "0"
)
print(
    "PASS combination capture, cumulative integer refund split, residual and reversal",
    flush=True,
)

for automatic in (False, True):
    oid = order(topup(147, "wise"))
    ready(oid)
    simulate(oid, "manual")
    done(oid, "review")
    txid = sql(f"SELECT external_id FROM portal.payment_intents WHERE order_id='{oid}'")
    assert any(
        e["transaction_id"] == txid for e in req("/commerce/wise/unmatched", key=maker)
    )
    req("/commerce/wise/unmatched", key=restricted, status=403)
    review = proposal(oid, txid)
    data = dict(expected=admin_order(oid)["revision"], review_id=review)
    path = "wise/" + oid + "/approve"
    write(path, data, maker, 403)
    before = wallet()
    if automatic:

        def approve():
            from lab import urlopen, Request, HTTPError, hub, json

            try:
                response = urlopen(
                    Request(
                        hub + "/commerce/" + path,
                        json.dumps(dict(data, reason="race")).encode(),
                        {
                            "Authorization": "Bearer " + checker,
                            "Content-Type": "application/json",
                            "Idempotency-Key": str(uuid4()),
                        },
                    )
                )
            except HTTPError as err:
                response = err
            assert response.status in (200, 409)

        parallel(lambda: simulate(oid, "success"), approve)
    else:
        write(path, data, checker)
        simulate(oid, "success")
    done(oid)
    sleep(0.65)
    assert receipt_count(oid) == "1" and wallet() == (before[0] + 147, 0)
    write(path, data, checker, 409)
    assert not any(
        e["transaction_id"] == txid for e in req("/commerce/wise/unmatched", key=maker)
    )
    late = sql(f"""SET search_path=portal;
        SELECT record_fact(i.id,i.channel_id,jsonb_build_object('state','paid','provider','wise',
         'merchant',pc.merchant,'currency','USD','environment',pc.environment,'transaction','{txid}',
         'amount','110','balance',pc.settings->>'balance','reference',i.reference,'at',now()))
        FROM payment_intents i JOIN payment_channels pc ON pc.id=i.channel_id WHERE i.order_id='{oid}'""")
    assert late == "contradiction"
    assert (
        sql(
            f"SELECT count(*) FROM portal.payment_exceptions WHERE order_id='{oid}' AND cause='contradiction' AND resolved_at IS NULL"
        )
        == "1"
    )
    assert receipt_count(oid) == "1" and wallet() == (before[0] + 147, 0)
print(
    "PASS Wise proposal, self-review refusal, economic identity and automatic/manual race",
    flush=True,
)

svc = next(s for s in buyer.call("/services") if s["order_id"] == paid)
sid = svc["id"]
renew = dict(single, kind="renew", service_id=sid)
foreign.call("/orders", renew, 404, key=str(uuid4()))
sub = sql(f"SELECT subscription_id FROM portal.customer_services WHERE id='{sid}'")
assert sql(f"SELECT count(*) FROM public.routing_links WHERE subscription={sub}") == "1"
sql(f"""WITH r AS (INSERT INTO public.reports(node,event,at,received,digest)
SELECT id,gen_random_uuid()::text,extract(epoch FROM now())::bigint,extract(epoch FROM now())::bigint,repeat('a',64)
 FROM public.nodes WHERE ready LIMIT 1 RETURNING id)
INSERT INTO public.usage SELECT id,{sub},31,71 FROM r""")
usage_query = f"SELECT concat(since,':',reset_report,':',(SELECT sum(up+down) FROM public.usage WHERE subscription={sub})) FROM public.subscriptions WHERE id={sub}"
used = sql(usage_query)
assert used.endswith(":102")
pending_renewal = order(dict(renew, channel="wise", wallet="0"))
ready(pending_renewal)
refund(paid, cost, 409)
send(orig + pending_renewal + "/cancel", {})
done(pending_renewal, "canceled")
# Rejecting evidence restores an unexpired Wise order and expires a past
# deadline. Neither can strand the renewal slot or its wallet hold.
for late in [False, True]:
    prior = wallet()
    pending = order(dict(renew, channel="wise", wallet="25"))
    ready(pending)
    simulate(pending, "manual")
    done(pending, "review")
    review = proposal(pending, str(uuid4()))
    current = admin_order(pending)
    if late:
        sql(
            f"UPDATE portal.payment_intents SET quote_until=now()-interval '2s' WHERE order_id='{pending}'"
        )
    decision = dict(expected=current["revision"], review_id=review)
    write("wise/" + pending + "/reject", decision, maker, 403)
    write("wise/" + pending + "/reject", decision, checker)
    x = done(pending, "expired" if late else "pending")
    assert x["revision"] > current["revision"] and x["payment"] == x["status"]
    if not late:
        send(orig + pending + "/cancel", {})
        done(pending, "canceled")
    assert wallet() == prior
sql(f"UPDATE public.routing_links SET enabled=true WHERE subscription={sub}")
renewed = order(renew)
done(renewed)
assert sql(usage_query) == used
updated = next(s for s in buyer.call("/services") if s["id"] == sid)
assert updated["expires_at"] > svc["expires_at"]
assert (
    sql(f"SELECT subscription_id FROM portal.customer_services WHERE id='{sid}'") == sub
)
print("PASS renewal reuses subscription, route and traffic cycle", flush=True)

assert sql(f"SELECT enabled FROM public.routing_links WHERE subscription={sub}") == "t"
audit_cols = f"SELECT previous_expiry,granted_revision FROM portal.fulfillment_jobs WHERE order_id='{renewed}'"
audit = sql(audit_cols)
assert len(audit) > 10
refund(renewed, cost)
wait(renewed, lambda x: x["status"] == "refunded" and x["job"] == "done")
assert sql(audit_cols) == audit
assert sql(f"SELECT enabled FROM public.routing_links WHERE subscription={sub}") == "t"
for topic in [
    "paid",
    "fulfilled",
    "wise_rejected",
    "wise_confirmed",
    "refund_succeeded",
]:
    assert (
        int(
            sql(
                f"SELECT count(*) FROM portal.inbox_items WHERE customer_id='{user}' AND template='{topic}'"
            )
        )
        > 0
    )
print(
    "PASS transactional inbox for payment, fulfillment, refund, Wise approval and rejection"
)
print(
    "PASS Wise reject before/after expiry, renewable slot, routing state and reversal evidence"
)
test_rollback(order, single, wait, admin_order, done)
from shop_locks import verify_locks

verify_locks(user, paid)
from shop_hooks import verify_hooks

verify_hooks(order, ready, combo, send, done)
