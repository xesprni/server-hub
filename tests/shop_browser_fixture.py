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
if sys.argv[2:] == ["alerts"]:
    # Exercise the real reminder worker on a separate service belonging to
    # the disposable browser customer. Leave the service under test usable.
    sid, sub = sql(f"""SELECT id,subscription_id FROM portal.customer_services
      WHERE customer_id='{customer}' AND routing_link IS NULL""").split("|")
    sql(f"""BEGIN;
      UPDATE public.subscriptions SET quota=100 WHERE id={int(sub)};
      WITH rec AS (INSERT INTO public.reports(node,event,at,received,digest)
        SELECT id,gen_random_uuid()::text,extract(epoch FROM now())::bigint,
               extract(epoch FROM now())::bigint,repeat('a',64) FROM public.nodes LIMIT 1 RETURNING id)
      INSERT INTO public.usage SELECT id,{int(sub)},60,40 FROM rec;
      UPDATE portal.customer_services SET expires_at=now()+interval '1 day',remind_at=now()
        WHERE id='{UUID(sid)}' AND customer_id='{customer}';
      COMMIT;""")
    sql("SELECT portal.remind_services()", "hub_fulfill")
elif sys.argv[2:] in (["idle"], ["expired"], ["seen"]):
    if sys.argv[2] != "seen":
        minutes = 29 if sys.argv[2] == "idle" else 30
        sql(
            f"UPDATE portal.sessions SET last_seen=clock_timestamp()-interval '{minutes} minutes' WHERE customer_id='{customer}' AND NOT revoked"
        )
    print(
        sql(
            f"SELECT last_seen FROM portal.sessions WHERE customer_id='{customer}' AND NOT revoked"
        )
    )
elif sys.argv[2:] == ["legacy"]:
    sql(f"UPDATE portal.sessions SET shop_proof=NULL WHERE customer_id='{customer}'")
else:
    assert sys.argv[2:] in (["review"], ["wise"])
    kind = "wise" if sys.argv[2] == "wise" else "stripe"
    oid, rid = uuid4(), uuid4()
    sql(f"""BEGIN;
    SET search_path=portal;
    INSERT INTO orders(id,customer_id,kind,status,total,wallet,external_due,channel_id,brand,locale,terms,expires_at)
    SELECT '{oid}','{customer}','topup','pending',375,0,375,ch.id,'{{"name":"Test"}}','en',terms,now()+interval '10 minutes'
      FROM commerce_policy CROSS JOIN payment_channels ch WHERE ch.kind='{kind}' AND ch.current_version;
    INSERT INTO payment_intents(order_id,channel_id,reference,state,external_id,quote_until)
      SELECT id,channel_id,upper(substr(replace(id::text,'-',''),1,16)),'pending',gen_random_uuid()::text,expires_at FROM orders WHERE id='{oid}';
    SELECT mark_paid(o,'{rid}','{{}}') FROM orders o WHERE id='{oid}';
    SELECT request_refund(o,375,'fixture','review required') FROM orders o WHERE id='{oid}';
    UPDATE refunds SET state='review',note='retry_limit',attempts=8,
      external_id=CASE WHEN '{kind}'='wise' THEN '302' END WHERE order_id='{oid}';
    COMMIT;""")
    print(oid)
