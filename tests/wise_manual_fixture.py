"""Manual Wise facts for a disposable, sandbox-only browser environment."""

import json
import os
import sys
from uuid import UUID, uuid4

from portal_db import sql

assert os.environ["TEST_SHOP"] == "disposable"
customer = UUID(sys.argv[1])


def setup():
    assert (
        sql("SELECT count(*) FROM portal.payment_channels WHERE environment='live'")
        == "0"
    )
    channel = uuid4()
    # return_debits only accepts the live discriminator. This synthetic
    # merchant is disabled, non-current and holds no usable credentials.
    sql(f"""INSERT INTO portal.payment_channels(id,kind,environment,merchant,version,enabled,current_version,
       settings,key_id,credential,hook_secret)
       SELECT '{channel}','wise','live','77',max(version)+1,false,false,
       '{{"balance":"10"}}','test','test','test' FROM portal.payment_channels WHERE kind='wise'""")
    orders = []
    for bound in (False, True):
        oid, intent = uuid4(), uuid4()
        orders.append(str(oid))
        reference = oid.hex[:12].upper()
        settled = sql(f"""BEGIN;
        SET LOCAL search_path=portal;
        INSERT INTO orders(id,customer_id,kind,status,total,wallet,external_due,channel_id,brand,locale,terms,expires_at)
        SELECT '{oid}','{customer}','topup','pending',375,0,375,'{channel}','{{}}','en',terms,now()+interval '10 minutes'
          FROM commerce_policy;
        INSERT INTO payment_intents(id,order_id,channel_id,reference,state,quote_until)
          VALUES('{intent}','{oid}','{channel}','{reference}','pending',now()+interval '10 minutes');
        SELECT record_fact('{intent}','{channel}',jsonb_build_object('amount','375','merchant','77',
          'environment','live','currency','USD','provider','wise','balance','10','reference','{reference}',
          'transaction','{uuid4()}','state','paid'),true);
        SELECT request_refund(o,375,'fixture','review required') FROM orders o WHERE id='{oid}';
        UPDATE refunds SET state='review',external_id={"'70004'" if bound else "NULL"} WHERE order_id='{oid}';
        COMMIT;""")
        assert settled.splitlines()[0] == "settled"
    assert (
        sql(f"""SELECT count(*) FROM portal.receipts r JOIN portal.orders o ON o.id=r.order_id WHERE o.customer_id='{customer}'
        AND evidence->>'manual'='true' AND evidence->>'return_ref' IS NULL""")
        == "2"
    )
    for transfer, amount in [(70002, 475), (70003, 650), (70004, 650)]:
        # Same restricted entry point as a verified webhook, without making
        # a network call to a bank or enabling any live worker.
        assert (
            sql(
                f"""SELECT portal.record_bank_debit('{channel}','{uuid4()}','{uuid4().hex + uuid4().hex}',
          jsonb_build_object('transfer','{transfer}','merchant','77','balance','10','currency','USD',
          'minor','{amount}','occurred_at',now()))""",
                "portal_hook",
            )
            == "t"
        )
    print(json.dumps(orders))


def snapshot():
    assert (
        sql("""SELECT count(*) FROM (SELECT id FROM portal.journal_lines GROUP BY id
      HAVING count(*)<>2 OR sum(minor)<>0) broken""")
        == "0"
    )
    print(
        sql(f"""SELECT available,held,
       (SELECT count(*) FROM portal.wallet_ledger WHERE customer_id='{customer}'),
       (SELECT count(*) FROM portal.wallet_ledger WHERE customer_id='{customer}' AND kind='reversal'),
       (SELECT coalesce(sum(amount),0) FROM portal.wallet_ledger WHERE customer_id='{customer}' AND kind='adjust')
       FROM portal.wallet_accounts WHERE customer_id='{customer}'""")
    )


if sys.argv[2:] == ["setup"]:
    setup()
else:
    assert sys.argv[2:] == ["snapshot"]
    snapshot()
