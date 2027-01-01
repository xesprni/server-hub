-- Apply the same barrier to the two updatable administrative projections.
ALTER VIEW customer_directory SET (security_barrier=true);
ALTER VIEW session_control SET (security_barrier=true);

CREATE OR REPLACE FUNCTION shop_write(proof bytea,op text,arg jsonb,idem uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE c uuid; result_data jsonb; saved shop_requests; fingerprint bytea; ord orders; i payment_intents;
BEGIN
 c=shop_actor(proof);
 IF idem IS NULL THEN RAISE EXCEPTION 'key required' USING ERRCODE='22023'; END IF;
 fingerprint=sha256(convert_to(arg::text,'UTF8'));
 SELECT * INTO saved FROM shop_requests WHERE customer_id=c AND operation=op AND command_key=idem;
 IF FOUND THEN
    IF saved.request_hash<>fingerprint THEN RAISE EXCEPTION 'key conflict' USING ERRCODE='P4003'; END IF;
    RETURN saved.result;
 END IF;
 IF op IN ('add','quantity','remove','clear') THEN result_data=cart_change(c,op,arg);
 ELSIF op='checkout' THEN result_data=jsonb_build_object('id',create_checkout(c,arg,coalesce((arg->>'local')::boolean,false)));
 ELSIF op IN ('cancel','resume','simulate') THEN
    SELECT * INTO ord FROM orders WHERE id=(arg->>'id')::uuid AND customer_id=c FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
    SELECT * INTO i FROM payment_intents WHERE order_id=ord.id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'no payment' USING ERRCODE='P4003'; END IF;
    IF op='simulate' THEN
       IF arg->>'local' IS DISTINCT FROM 'true' OR NOT EXISTS(SELECT FROM payment_channels ch WHERE ch.id=i.channel_id AND ch.environment='sandbox') OR
          arg->>'scenario' IS NULL OR arg->>'scenario' NOT IN ('success','confirming','manual','failure','timeout','tamper','replay','late','short','wrong_chain')
       THEN RAISE EXCEPTION 'forbidden' USING ERRCODE='42501'; END IF;
       INSERT INTO test_receipts(intent_id,payload,command) VALUES(i.id,jsonb_build_object('request',arg->>'scenario'),idem)
       ON CONFLICT(intent_id) DO UPDATE SET command=excluded.command,payload=excluded.payload
       WHERE NOT test_receipts.payload ? 'request' AND (test_receipts.payload->>'state' IS DISTINCT FROM 'paid' OR arg->>'scenario'='replay');
       IF NOT FOUND THEN RAISE EXCEPTION 'processing' USING ERRCODE='P4003'; END IF;
    ELSE
       IF ord.status NOT IN ('pending','processing') THEN RAISE EXCEPTION 'closed' USING ERRCODE='P4003'; END IF;
       IF op='cancel' AND i.state='queued' AND i.attempts=0 THEN
          PERFORM close_unpaid(ord,'canceled');
       ELSIF op='cancel' AND i.state='pending' THEN
          UPDATE payment_intents SET state='canceling',
             note=CASE WHEN note='reconciling' THEN note ELSE 'cancel' END,
             next_at=CASE WHEN note='reconciling' THEN next_at ELSE now() END WHERE id=i.id;
          UPDATE orders SET revision=revision+1 WHERE id=ord.id;
       ELSIF op='resume' THEN
          -- Resuming a checkout cannot override the error budget or a lease.
          UPDATE payment_intents SET next_at=now() WHERE id=i.id AND note<>'reconciling'
             AND attempts=0 AND lease IS NULL AND state IN ('pending','confirming');
       ELSE RAISE EXCEPTION 'processing' USING ERRCODE='P4003'; END IF;
    END IF;
    result_data=jsonb_build_object('id',ord.id);
 ELSE RAISE EXCEPTION 'unknown' USING ERRCODE='22023'; END IF;
 INSERT INTO shop_requests(customer_id,operation,command_key,request_hash,result) VALUES(c,op,idem,fingerprint,result_data);
 RETURN result_data;
END $$;
