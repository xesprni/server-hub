"""Only the loopback browser regression invokes this isolated SQL fixture."""

from portal_db import sql
from uuid import UUID, uuid4
import os
import sys

assert os.environ["TEST_SHOP"] == "disposable"
customer = UUID(sys.argv[1])
assert (
    sql("SELECT count(*) FROM portal.payment_channels WHERE environment='live'") == "0"
)
if sys.argv[2:] == ["legacy"]:
    sql(f"UPDATE portal.sessions SET shop_proof=NULL WHERE customer_id='{customer}'")
else:
    assert sys.argv[2:] == ["review"]
    oid, rid = uuid4(), uuid4()
    sql(f"""BEGIN;
    SET search_path=portal;
    INSERT INTO orders(id,customer_id,kind,status,total,wallet,external_due,channel_id,brand,locale,terms,expires_at)
    SELECT '{oid}','{customer}','topup','pending',375,0,375,ch.id,'{{"name":"Test"}}','en',terms,now()+interval '10 minutes'
      FROM commerce_policy CROSS JOIN payment_channels ch WHERE ch.kind='stripe' AND ch.current_version;
    INSERT INTO payment_intents(order_id,channel_id,reference,state,external_id,quote_until)
      SELECT id,channel_id,upper(substr(replace(id::text,'-',''),1,16)),'pending',gen_random_uuid()::text,expires_at FROM orders WHERE id='{oid}';
    SELECT mark_paid(o,'{rid}','{{}}') FROM orders o WHERE id='{oid}';
    SELECT request_refund(o,375,'fixture','review required') FROM orders o WHERE id='{oid}';
    UPDATE refunds SET state='review',note='retry_limit',attempts=8 WHERE order_id='{oid}';
    COMMIT;""")
    print(oid)
