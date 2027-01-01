"""Real SQL worker protocol with synthetic facts. No external worker or HTTP provider."""

from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
import json
import os
from commerce import req, write, role
from portal_auth import Browser, create
from portal_db import sql
from shop_fixture import finance_roles

assert os.environ["TEST_SHOP"] == "disposable"
user = Browser()
create(user)
uid = user.call("/me")["id"]
staff = finance_roles()
maker, checker = staff["maker"], staff["checker"]
restricted = role("ordinary", ["commerce.orders.read", "commerce.orders.approve"])
assert req("/commerce/customers/" + uid)["customer"]["wallet_version"] == 0
adjust = "customers/" + uid + "/adjust"
write(adjust, dict(direction="credit", expected=0, minor="800"))
write(adjust, dict(direction="credit", expected=0, minor="800"), status=409)
assert (
    json.loads(
        write(adjust, dict(direction="debit", expected=1, minor="801"), status=409)
    )["code"]
    == "insufficient_funds"
)
assert req("/commerce/customers/" + uid)["customer"]["wallet_version"] == 1


def db(q):
    return sql("SET search_path=portal; " + q)


def balance():
    w = user.call("/wallet")
    return int(w["available"]), int(w["held"])


def detail(oid):
    return req("/commerce/orders/" + oid)


def parallel(fn):
    with ThreadPoolExecutor(max_workers=4) as pool:
        return list(pool.map(lambda _: fn(), range(4)))


def claim():
    v = sql("SELECT portal.claim_payment('live')", "portal_settlement")
    if v:
        job = json.loads(v)
        assert "hook_secret" not in job["channel"]
        return job


def finish(job, data, task=None):
    action = task or job["job"]
    resource = job["refund"] or job["intent"]
    return sql(
        f"""SELECT portal.finish_payment('{action}','{resource}','{job["lease"]}','{json.dumps(data)}')""",
        "portal_settlement",
    )


def approve(oid, action, **args):
    path = "orders/" + oid + "/"
    x = detail(oid)
    payload = dict(
        action=action, expected=x["revision"], evidence="external-statement", **args
    )
    case = write(path + "propose", payload, maker)["operation_id"]
    decision = dict(
        expected=detail(oid)["revision"], review_id=case, evidence="independent-check"
    )
    write(path + "approve", decision, maker, 403)
    write(path + "approve", decision, restricted, 403)
    write(path + "approve", dict(decision, expected=x["revision"]), checker, 409)
    principal = req("/me", key=maker)["name"]
    for name, global_access in [
        (principal, "true"),
        (req("/me", key=restricted)["name"], "true"),
        (principal, "false"),
    ]:
        data = json.dumps(dict(decision, reason="manual", resource=oid))
        try:
            sql(
                f"""SELECT portal.shop_admin('orders.approve','{data}','{name}','{{}}',{global_access})""",
                "hub_app",
            )
        except RuntimeError as e:
            assert "self approval" in str(e) or "review permission" in str(e)
        else:
            raise AssertionError("checker gate bypassed")
    key = str(uuid4())
    accepted = write(path + "approve", decision, checker, event=key)
    assert write(path + "approve", decision, checker, event=key) == accepted
    write(path + "approve", decision, checker, 409)
    return detail(oid)


def fixture(kind="stripe", state="queued", paid=False, transfer="123", amount=100):
    oid, channel, pi = str(uuid4()), str(uuid4()), str(uuid4())
    ref = oid.split("-")[0].upper()
    # Only the sandbox worker exists. A separate isolated namespace lets
    # the test drive all real claims and completions without scheduling races.
    db(f"""
    INSERT INTO payment_channels(id,kind,environment,merchant,version,enabled,current_version,settings,key_id,credential,hook_secret)
      SELECT '{channel}','{kind}','live','77',coalesce(max(version),0)+1,false,false,'{{"balance":"10"}}','test','test','test' FROM payment_channels WHERE kind='{kind}';
    INSERT INTO orders(id,customer_id,kind,status,total,wallet,external_due,channel_id,brand,locale,terms,expires_at)
      SELECT '{oid}','{uid}','{"topup" if paid else "purchase"}','pending',{amount if paid else 140},{0 if paid else 40},{amount},'{channel}','{{}}','en',terms,now()+interval '15 minutes' FROM commerce_policy;
    INSERT INTO payment_intents(id,order_id,channel_id,reference,state,external_id,quote_until)
      VALUES('{pi}','{oid}','{channel}','{ref}','{state}',{"NULL" if state == "queued" else "'" + pi + "'"},now()+interval '15 minutes');
    """)
    if paid:
        tx = str(uuid4())
        db(
            f"""SELECT mark_paid(o,'{tx}',jsonb_build_object('return_ref','TRANSFER-{transfer}')) FROM orders o WHERE id='{oid}'"""
        )
    else:
        db(
            f"SELECT post_pair('{uid}','{oid}','{oid}:hold','hold','available','held',40)"
        )
    return oid, pi, channel


def due(pi):
    db(f"UPDATE payment_intents SET next_at=now()-interval '1s' WHERE id='{pi}'")


def fact(j, state, amount):
    return dict(
        provider=j["channel"]["kind"],
        environment="live",
        merchant="77",
        currency="USD",
        transaction=j["intent"],
        reference=j["reference"],
        external_id=j["intent"],
        state=state,
        amount=str(amount),
        zero_verified=amount == 0,
    )


def attempts(target, refund=False):
    observed = []
    for n in range(1, 9):
        j = claim()
        assert j and j["job"] == ("refund" if refund else "expire")
        observed.append(j["lease"])
        result = finish(j, {"error": True})
        assert claim() is None
        if n == 8:
            assert result == "review"
        else:
            table = "refunds" if refund else "payment_intents"
            delay = db(
                f"SELECT ceil(extract(epoch FROM next_at-now()))::int FROM {table} WHERE id='{target}'"
            )
            assert 5 * 2 ** (n - 1) - 2 <= int(delay) <= 5 * 2 ** (n - 1)
            db(f"UPDATE {table} SET next_at=now() WHERE id='{target}'")
    assert len(set(observed)) == 8


oid, pi, ch = fixture()
db(f"UPDATE payment_intents SET quote_until=now()-interval '1s' WHERE id='{pi}'")
assert claim() is None and detail(oid)["status"] == "expired" and balance() == (800, 0)
oid, pi, ch = fixture("crypto")
j = claim()
assert j["job"] == "create"
expiry = db("SELECT floor(extract(epoch FROM now()))::bigint+912")
assert finish(j, dict(external_id=pi, expired_at=int(expiry), quote={})) == "created"
assert (
    db(
        f"SELECT extract(epoch FROM quote_until)::bigint FROM payment_intents WHERE id='{pi}'"
    )
    == expiry
)
db(f"UPDATE payment_intents SET quote_until=now()-interval '1s' WHERE id='{pi}'")
j = claim()
assert finish(j, fact(j, "pending", 0)) == "waiting" and claim() is None
db(f"UPDATE payment_intents SET quote_until=now()-interval '3 minutes' WHERE id='{pi}'")
attempts(pi)
assert balance() == (760, 40) and detail(oid)["status"] == "review"
assert (
    db(f"""SELECT record_fact('{pi}','{ch}','{json.dumps(fact(j, "expired", 0))}')""")
    == "expired"
)
assert balance() == (800, 0)
assert (
    db(f"""SELECT record_fact('{pi}','{ch}','{json.dumps(fact(j, "paid", 100))}')""")
    == "closed"
)
assert balance() == (800, 0)
approve(oid, "exception_returned", external_id="late-return")
assert detail(oid)["exceptions"][0]["resolved_at"]
oid, pi, ch = fixture()
db(f"UPDATE payment_intents SET attempts=7,state='creating' WHERE id='{pi}'")
j = claim()
assert finish(j, dict(error=True)) == "review"
assert balance() == (760, 40)
assert approve(oid, "close_unpaid")["status"] == "canceled" and balance() == (800, 0)
print(
    "PASS expired unsent, invoice delay, grace, eight bounded polls, verified zero, late receipt and dual closure",
    flush=True,
)


def refund(oid, n=100, code=200):
    return write(
        "orders/" + oid + "/refund",
        dict(expected=detail(oid)["revision"], minor=str(n)),
        status=code,
    )


oid, pi, ch = fixture("stripe", "pending", True)
rid = refund(oid)["operation_id"]
assert balance() == (800, 100)
attempts(rid, True)
assert approve(oid, "refund_retry", refund_id=rid)["status"] == "refunding"
jobs = [j for j in parallel(claim) if j]
assert len(jobs) == 1 and jobs[0]["refund"] == rid
j = jobs[0]
assert finish(j, {}, "dispatch") == "dispatch"
assert finish(j, {}, "dispatch") == "stale"
assert finish(j, {"state": "failed"}) == "review"
assert approve(oid, "refund_void", refund_id=rid)[
    "status"
] == "fulfilled" and balance() == (900, 0)
rid = refund(oid)["operation_id"]
j = claim()
assert finish(j, {}, "dispatch") == "dispatch"
assert finish(j, dict(error=True)) == "pending"
db(f"UPDATE refunds SET next_at=now() WHERE id='{rid}'")
retry = claim()
assert retry["refund"] == rid and retry["dispatched"] and retry["replay_safe"]
result = parallel(lambda: finish(retry, dict(state="succeeded", external_id="re_test")))
assert sorted(result) == ["stale"] * 3 + ["succeeded"]
assert balance() == (800, 0) and detail(oid)["refunded"] == "100"
visible = user.call("/orders/" + oid)
assert len(visible["refunds"]) == 2 and "resolutions" not in visible
assert all(
    not set(r).intersection({"actor", "reason", "external_id", "observed", "debits"})
    for r in visible["refunds"]
)
print(
    "PASS refund backoff, retry, exclusive lease, dispatch fence, void, new refund, four completions and receipt redaction",
    flush=True,
)
for index, actual in enumerate([98, 103, None]):
    ref = str(900 + index)
    oid, pi, ch = fixture("wise", "pending", True, ref)
    assert json.loads(refund(oid, 50, 409))["code"] == "external_share"
    assert json.loads(refund(oid, 101, 409))["code"] == "refund_limit"
    assert balance() == (900, 0) and not detail(oid)["refunds"]
    rid = refund(oid)["operation_id"]
    j = claim()
    # Each fixture uses the transfer reference from immutable receipt evidence.
    assert finish(j, dict(external_id=ref), "dispatch") == "dispatch"
    if actual is None:
        db(f"UPDATE refunds SET deadline=now() WHERE id='{rid}'")
    else:
        # Simulate a signed debit arriving under the next credential version.
        rotated = db(f"""INSERT INTO payment_channels(kind,environment,merchant,version,enabled,current_version,settings,key_id,credential,hook_secret)
         SELECT 'wise','live','77',coalesce(max(version),0)+1,false,false,'{{"balance":"10"}}','test','test','test' FROM payment_channels WHERE kind='wise' RETURNING id""")
        sql(
            f"""SELECT portal.record_bank_debit('{rotated}','{ref}',repeat('e',64),
          jsonb_build_object('transfer','{ref}','merchant','77','balance','10','currency','USD','minor','{actual}','occurred_at',now()))""",
            "portal_hook",
        )
    assert finish(j, dict(state="pending", external_id=ref)) == "review"
    r = detail(oid)["refunds"][0]
    assert r["note"] == ("return_overdue" if actual is None else "debit_difference")
    if actual:
        assert r["observed"] == str(actual) and r["debits"]
        write(
            "orders/" + oid + "/propose",
            dict(
                action="refund_void",
                refund_id=rid,
                evidence="test",
                expected=detail(oid)["revision"],
            ),
            maker,
            409,
        )
        x = approve(
            oid, "refund_post", refund_id=rid, external_id=ref, observed=str(actual)
        )
        assert x["status"] == "refunded" and x["refunds"][0]["difference"] == str(
            actual - 100
        )
    else:
        assert approve(oid, "refund_void", refund_id=rid)["status"] == "fulfilled"
    assert balance() == (800 if actual else 900, 0)
assert (
    db(
        "SELECT count(*) FROM (SELECT id FROM journal_lines GROUP BY id HAVING sum(minor)<>0 OR count(*)<>2) broken"
    )
    == "0"
)
print(
    "PASS Wise partial rejection before hold, short and excess debit write-offs, missing debit timeout, balanced journal",
    flush=True,
)

# Even a proposal made before an exception must be checked again at approval.
for cause in ["recipient", "amount", "other"]:
    oid, pi, ch = fixture("wise", "pending")
    tx = str(uuid4())
    o = detail(oid)
    proposal = write(
        "wise/" + oid + "/propose",
        dict(
            expected=o["revision"],
            transaction_id=tx,
            evidence="statement",
            minor="100",
            currency="USD",
            recipient="10",
            reference=o["reference"],
        ),
        maker,
    )
    other = fixture("wise", "pending")[0] if cause == "other" else oid
    db(f"""INSERT INTO payment_exceptions(channel_id,order_id,transaction_id,cause,amount)
      VALUES('{ch}','{other}','{tx}','{cause}',{90 if cause == "amount" else 100})""")
    write(
        "wise/" + oid + "/approve",
        dict(review_id=proposal["operation_id"], expected=detail(oid)["revision"]),
        checker,
        409,
    )
    assert db(f"SELECT count(*) FROM receipts WHERE order_id='{oid}'") == "0"
    assert (
        db(
            f"SELECT resolved_at IS NULL FROM payment_exceptions WHERE transaction_id='{tx}'"
        )
        == "t"
    )
    db(f"UPDATE payment_intents SET state='review' WHERE order_id='{other}'")
oid, pi, ch = fixture("wise", "pending", True, "922")
rid = refund(oid)["operation_id"]
db(f"UPDATE refunds SET state='review' WHERE id='{rid}'")
for ref, n, code in [("923", "100", 400), ("922", "50000", 409)]:
    write(
        "orders/" + oid + "/propose",
        dict(
            action="refund_post",
            refund_id=rid,
            external_id=ref,
            observed=n,
            evidence="bank",
            expected=detail(oid)["revision"],
        ),
        maker,
        code,
    )
assert (
    approve(oid, "refund_post", refund_id=rid, external_id="922", observed="100")[
        "status"
    ]
    == "refunded"
)
event = db(
    f"INSERT INTO payment_webhook_events(channel_id,event_id,digest,lookup,attempts) VALUES('{ch}','spent',repeat('d',64),'unknown',8) RETURNING id"
)
assert claim() is None
assert (
    db(f"SELECT attempts,outcome FROM payment_webhook_events WHERE id='{event}'")
    == "8|review"
)
print(
    "PASS late Wise contradictions, refund anchor and cap, expired eighth webhook lease"
)


# Both stages check the bank facts. Seed old proposals directly to exercise
# approval of amounts that a new proposal cannot submit anymore.
def return_case(due):
    ref = str(uuid4().int % 10**18)
    oid, _, channel = fixture("wise", "pending", True, ref, due)
    rid = refund(oid, due)["operation_id"]
    db(f"UPDATE refunds SET state='review' WHERE id='{rid}'")
    return oid, rid, channel, ref


def debit(channel, ref, amount, account="10"):
    assert (
        sql(
            f"""SELECT portal.record_bank_debit('{channel}','{uuid4()}','{uuid4().hex + uuid4().hex}',
          jsonb_build_object('transfer','{ref}','merchant','77','balance','{account}','currency','USD','minor','{amount}','occurred_at',now()))""",
            "portal_hook",
        )
        == "t"
    )


def reject(oid, rid, ref, actual, code, approval=False):
    current = detail(oid)
    before = balance()
    data = dict(expected=current["revision"], evidence="review")
    if approval:
        event = db(f"""INSERT INTO resolutions(order_id,refund_id,revision,action,proposer,evidence,reason,external_id,observed)
         VALUES('{oid}','{rid}',{current["revision"]},'refund_post','legacy','old','old','{ref}',{actual}) RETURNING id""")
        data.update(review_id=event)
    else:
        data.update(
            action="refund_post", external_id=ref, refund_id=rid, observed=str(actual)
        )
    route = "orders/" + oid + ("/approve" if approval else "/propose")
    assert (
        json.loads(write(route, data, checker if approval else maker, 409))["code"]
        == code
    )
    after = detail(oid)
    assert balance() == before and after["revision"] == current["revision"]
    assert after["refunds"][0]["state"] == "review" and after["status"] == "refunding"
    if approval:
        assert after["resolutions"][0]["state"] == "proposed"
        write("orders/" + oid + "/reject", data, checker)


for due, limit in [(375, 100), (5003, 1000), (200000, 10000)]:
    for sign in [-1, 1]:
        edge = due + sign * limit
        oid, rid, channel, ref = return_case(due)
        for stage in [False, True]:
            reject(oid, rid, ref, edge + sign, "return_evidence", stage)
        assert (
            approve(
                oid, "refund_post", refund_id=rid, external_id=ref, observed=str(edge)
            )["status"]
            == "refunded"
        )

oid, rid, channel, ref = return_case(200000)
for n in [1, 999999999999999]:
    reject(oid, rid, ref, n, "return_evidence")
for n in ["0", "-1", "9223372036854775808"]:
    write(
        "orders/" + oid + "/propose",
        dict(
            action="refund_post",
            refund_id=rid,
            external_id=ref,
            observed=n,
            expected=detail(oid)["revision"],
            evidence="review",
        ),
        maker,
        400,
    )
debit(channel, "88", 1)
reject(oid, rid, ref, 1, "return_evidence")
wrong = db("""INSERT INTO payment_channels(kind,environment,merchant,version,enabled,current_version,settings,key_id,credential,hook_secret)
 SELECT 'wise','live','77',max(version)+1,false,false,'{"balance":"11"}','test','test','test' FROM payment_channels WHERE kind='wise' RETURNING id""")
debit(wrong, ref, 1, "11")
reject(oid, rid, ref, 1, "return_evidence")
debit(channel, ref, 1)
reject(oid, rid, ref, 200000, "return_conflict")
assert (
    approve(oid, "refund_post", refund_id=rid, external_id=ref, observed="1")["status"]
    == "refunded"
)
oid, rid, channel, ref = return_case(5000)
event = write(
    "orders/" + oid + "/propose",
    dict(
        action="refund_post",
        external_id=ref,
        refund_id=rid,
        expected=detail(oid)["revision"],
        observed="5000",
        evidence="test",
    ),
    maker,
)["operation_id"]
debit(channel, ref, 8000)
before = balance()
reply = write(
    "orders/" + oid + "/approve",
    dict(expected=detail(oid)["revision"], review_id=event, evidence="test"),
    checker,
    409,
)
assert json.loads(reply)["code"] == "return_conflict" and before == balance()
assert detail(oid)["resolutions"][0]["state"] == "proposed"
late = db(f"SELECT transaction_id FROM receipts WHERE order_id='{oid}'")
db(f"""SELECT record_fact(NULL,'{channel}',jsonb_build_object('amount','2','merchant','77','environment','live',
 'currency','USD','provider','wise','balance','10','transaction','{late}','state','paid'))""")
assert any(
    r["transaction_id"] == late
    and r["order_id"] == oid
    and r["cause"] == "contradiction"
    for r in req("/commerce/wise/unmatched")
)
assert (
    db(
        "SELECT count(*) FROM (SELECT id FROM journal_lines GROUP BY id HAVING sum(minor)<>0 OR count(*)<>2) b"
    )
    == "0"
)
print(
    "PASS six inclusive Wise edges, twelve one-cent denials, extreme values, rotated and late debit evidence, unreferenced contradiction"
)
