"""Multi-connection PostgreSQL checks on the disposable sandbox only."""

from contextlib import contextmanager
from concurrent.futures import ThreadPoolExecutor
from subprocess import PIPE, Popen
import json
from uuid import uuid4
from portal_db import sql, docker


@contextmanager
def holding(statement, role):
    cmd = docker[:-1] + [
        "-i",
        docker[-1],
        "psql",
        "-XAtq",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        role,
        "-d",
        "hub",
    ]
    with Popen(cmd, stdin=PIPE, stdout=PIPE, text=True) as proc:
        proc.stdin.write(
            "BEGIN; SET LOCAL statement_timeout='5s'; "
            + statement
            + "; SELECT 'locked';\n"
        )
        proc.stdin.flush()
        for line in proc.stdout:
            if line.strip() == "locked":
                break
        else:
            raise AssertionError("lock unavailable")
        try:
            yield
        finally:
            proc.stdin.write("ROLLBACK;\n")
            proc.stdin.close()
            assert proc.wait(6) == 0


def verify_locks(user, source):
    proof = str(uuid4())
    lease = str(uuid4())
    sql(f"""INSERT INTO portal.sessions(id,customer_id,digest,device,expires_at,shop_proof)
     VALUES(gen_random_uuid(),'{user}',sha256('digest{proof}'),'test',now()+interval '1 hour',sha256('{proof}'))""")
    args = sql(f"""SELECT jsonb_build_object('kind','purchase','channel','balance','wallet',price::text,
      'quantity',1,'revision',snapshot->'revision','sku_id',sku_id,'expected_total',price::text)
     FROM portal.order_items WHERE order_id='{source}' LIMIT 1""")
    oid = sql(rf"""BEGIN; SET search_path=portal;
      SELECT shop_write('{proof}','checkout','{args}',gen_random_uuid())->>'id' AS oid \gset
      UPDATE fulfillment_jobs SET state='leased',lease='{lease}',lease_until=now()+interval '1 minute',created_at=now()-interval '20 minutes'
       WHERE order_id=:'oid';
      SELECT :'oid';COMMIT;""")
    assert sql("SELECT portal.claim_delivery()", "hub_fulfill") == ""
    assert (
        sql(f"SELECT state FROM portal.fulfillment_jobs WHERE order_id='{oid}'")
        == "leased"
    )
    read = f"""SELECT portal.shop_read('{proof}','order','{{"id":"{oid}"}}')->>'id'"""
    admin = f"""SELECT portal.shop_admin('orders.detail','{{"resource":"{oid}"}}','admin','{{}}',true)->>'id'"""
    with (
        holding(read, "portal_runtime"),
        holding(read, "portal_runtime"),
        holding(admin, "hub_app"),
    ):
        assert sql(read, "portal_runtime") == oid
        with ThreadPoolExecutor(max_workers=3) as pool:
            results = list(
                pool.map(
                    lambda _: sql(
                        f"SET lock_timeout='2s'; SELECT portal.deliver('{oid}','{lease}')",
                        "hub_fulfill",
                    ),
                    range(3),
                )
            )
        assert sorted(results) == ["f", "f", "t"]
    assert (
        sql(
            f"SELECT count(*) FROM portal.customer_services s JOIN portal.order_items i ON s.line_id=i.id WHERE i.order_id='{oid}'"
        )
        == "1"
    )
    assert (
        sql(f"SELECT portal.report_delivery_failure('{oid}','{lease}')", "hub_fulfill")
        == "f"
    )
    with holding(
        f"SELECT id FROM portal.orders WHERE id='{oid}' FOR UPDATE", "postgres"
    ):
        assert (
            sql(
                "SET statement_timeout='1s'; SELECT portal.claim_delivery()",
                "hub_fulfill",
            )
            == ""
        )
    with holding(
        f"SELECT portal.shop_write('{proof}','clear','{{}}',gen_random_uuid())",
        "portal_runtime",
    ):
        try:
            sql(
                f"SELECT id FROM portal.customers WHERE id='{user}' FOR NO KEY UPDATE NOWAIT"
            )
        except RuntimeError as e:
            assert "could not obtain lock" in str(e)
        else:
            raise AssertionError("write not serialized")
    print(
        "PASS two polling sessions and admin read overlap three deliveries, one service, write exclusion and stale failure refusal",
        flush=True,
    )
    plans = {
        "payment_pending": "SELECT next_at FROM payment_intents WHERE state IN ('queued','creating','pending','confirming','canceling') AND next_at<=now() ORDER BY next_at LIMIT 1",
        "debit_lookup": "SELECT lookup FROM payment_webhook_events WHERE outcome='bank_debit' AND channel_id=gen_random_uuid() AND lookup='100'",
        "refund_pending": "SELECT next_at FROM refunds WHERE state='pending' AND external_due>0 AND next_at<=now() ORDER BY next_at LIMIT 1",
        "order_directory": "SELECT created_at,id FROM orders ORDER BY created_at DESC,id LIMIT 50",
        "service_orders": f"SELECT service_id FROM orders WHERE service_id='{source}'",
        "service_directory": f"SELECT id FROM customer_services WHERE customer_id='{user}' ORDER BY expires_at DESC,id LIMIT 20",
    }
    for name, statement in plans.items():
        plan = sql(
            "SET search_path=portal; SET enable_seqscan=false; EXPLAIN (FORMAT JSON) "
            + statement.replace("gen_random_uuid()", f"'{source}'")
        )
        assert name in str(json.loads(plan)), (name, plan)
    for role in ["portal_hook", "portal_settlement"]:
        assert sql("SHOW timezone", role) == "UTC"
    print("PASS six indexed access paths and both UTC payment roles", flush=True)
