CREATE FUNCTION hook_channel(ch uuid) RETURNS jsonb
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
 SELECT jsonb_build_object('id',id,'kind',kind,'environment',environment,'merchant',merchant,
  'key_id',key_id,'verifier',hook_secret,'settings',settings)
 FROM payment_channels WHERE id=ch AND kind<>'balance' AND (enabled OR NOT current_version)
$$;
CREATE FUNCTION record_hook(ch uuid,event_key text,body_hash text,remote text) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
BEGIN
 IF length(event_key) NOT BETWEEN 1 AND 200 OR length(remote) NOT BETWEEN 1 AND 160 OR length(body_hash)<>64 THEN RETURN false; END IF;
 INSERT INTO payment_webhook_events(channel_id,event_id,digest,lookup) VALUES(ch,event_key,body_hash,remote)
 ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
CREATE FUNCTION claim_payment(mode text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE i payment_intents; o orders; ch payment_channels; e payment_webhook_events; r refunds;
 job text; token uuid=gen_random_uuid(); until_at timestamptz=now()+interval '45 seconds'; test test_receipts;
BEGIN
 SELECT a.* INTO e FROM payment_webhook_events a JOIN payment_channels pc ON pc.id=a.channel_id
 WHERE a.outcome='pending' AND pc.environment=mode AND coalesce(a.lease_until,'-infinity')<=now()
 ORDER BY a.received_at LIMIT 1 FOR UPDATE OF a SKIP LOCKED;
 IF FOUND THEN
    job='event';
    UPDATE payment_webhook_events SET lease=token,lease_until=until_at,attempts=attempts+1 WHERE id=e.id;
    SELECT * INTO i FROM payment_intents WHERE channel_id=e.channel_id AND external_id=e.lookup;
 ELSE
    SELECT a.* INTO r FROM refunds a JOIN orders b ON b.id=a.order_id JOIN payment_channels pc ON pc.id=b.channel_id
    WHERE a.state='pending' AND a.external_due>0 AND pc.environment=mode AND coalesce(a.lease_until,'-infinity')<=now()
    ORDER BY a.created_at LIMIT 1 FOR UPDATE OF a SKIP LOCKED;
    IF FOUND THEN
       job='refund';
       UPDATE refunds SET lease=token,lease_until=until_at WHERE id=r.id;
       SELECT * INTO STRICT i FROM payment_intents WHERE order_id=r.order_id;
    ELSE
       SELECT pi.* INTO i FROM payment_intents pi JOIN payment_channels pc ON pc.id=pi.channel_id
       LEFT JOIN test_receipts t ON t.intent_id=pi.id
       WHERE pc.environment=mode AND coalesce(pi.lease_until,'-infinity')<=now()
       AND ((pi.state IN ('queued','creating','pending','confirming','canceling') AND (pi.next_at<=now() OR pi.quote_until<=now()))
       OR (mode='sandbox' AND t.payload ? 'request' AND pi.external_id IS NOT NULL))
       ORDER BY (t.payload ? 'request') DESC NULLS LAST,pi.next_at LIMIT 1 FOR UPDATE OF pi SKIP LOCKED;
       IF NOT FOUND THEN RETURN NULL; END IF;
       SELECT * INTO test FROM test_receipts WHERE intent_id=i.id;
       job=CASE WHEN mode='sandbox' AND test.payload ? 'request' AND i.external_id IS NOT NULL THEN 'simulate'
         WHEN i.state IN ('queued','creating') THEN 'create'
         WHEN i.state='canceling' THEN 'cancel' WHEN i.quote_until<=now() THEN 'expire' ELSE 'poll' END;
       UPDATE payment_intents SET lease=token,lease_until=until_at,attempts=attempts+1,
          state=CASE WHEN job='create' THEN 'creating' ELSE state END WHERE id=i.id;
    END IF;
 END IF;
 SELECT * INTO STRICT ch FROM payment_channels WHERE id=coalesce(e.channel_id,i.channel_id);
 SELECT * INTO o FROM orders WHERE id=i.order_id;
 IF mode='sandbox' THEN SELECT * INTO test FROM test_receipts WHERE intent_id=i.id; END IF;
 RETURN jsonb_build_object('job',job,'lease',token,'channel',to_jsonb(ch),'event',e.id,'lookup',e.lookup,
     'order',o.id,'intent',i.id,'reference',i.reference,'external_id',i.external_id,'asset',i.asset,
     'network',i.network,'amount',o.external_due::text,'quote',i.quote,'until',i.quote_until,'note',i.note,
     'test',test.payload,'command',test.command,'refund',r.id,'refund_minor',r.external_due::text,
     'refund_external',r.external_id,'receipt',(SELECT evidence FROM receipts WHERE order_id=o.id),
     'transaction',(SELECT transaction_id FROM receipts WHERE order_id=o.id));
END $$;

CREATE FUNCTION finish_payment(job text,resource uuid,token uuid,data jsonb) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE i payment_intents; e payment_webhook_events; o orders; ch payment_channels; outcome_value text;
BEGIN
 IF job='event' THEN
   SELECT * INTO e FROM payment_webhook_events WHERE id=resource AND lease=token AND outcome='pending' FOR UPDATE;
   IF NOT FOUND THEN RETURN 'stale'; END IF;
   SELECT * INTO i FROM payment_intents WHERE channel_id=e.channel_id AND external_id=e.lookup;
   IF data ? 'error' THEN
     UPDATE payment_webhook_events SET lease=NULL,lease_until=now()+interval '10 seconds',
       outcome=CASE WHEN attempts>=8 THEN 'review' ELSE 'pending' END WHERE id=e.id;
     RETURN 'retry';
   END IF;
   outcome_value=record_fact(i.id,e.channel_id,data);
   UPDATE payment_webhook_events SET outcome=outcome_value,lease=NULL WHERE id=e.id;
   RETURN outcome_value;
 ELSIF job='refund' THEN
   PERFORM 1 FROM refunds WHERE id=resource AND lease=token AND state='pending' FOR UPDATE;
   IF NOT FOUND THEN RETURN 'stale'; END IF;
   RETURN complete_refund(resource,data->>'state',data->>'external_id');
 END IF;
 SELECT * INTO STRICT o FROM orders WHERE id=(SELECT order_id FROM payment_intents WHERE id=resource) FOR UPDATE;
 SELECT * INTO i FROM payment_intents WHERE id=resource AND lease=token FOR UPDATE;
 IF NOT FOUND THEN RETURN 'stale'; END IF;
 SELECT * INTO STRICT ch FROM payment_channels WHERE id=i.channel_id;
 UPDATE payment_intents SET lease=NULL,lease_until=NULL,next_at=now()+make_interval(secs=>coalesce((ch.settings->>'poll_seconds')::integer,30)) WHERE id=i.id;
 IF data ? 'error' THEN
    UPDATE payment_intents SET note='reconciling',next_at=now()+interval '10 seconds' WHERE id=i.id;
    IF i.attempts>=8 AND i.state='creating' THEN
     UPDATE payment_intents SET state='review' WHERE id=i.id;
     UPDATE orders SET status='review' WHERE id=o.id;
    END IF;
    RETURN 'retry';
 ELSIF job='create' THEN
    IF i.state<>'creating' OR length(data->>'external_id')<1 THEN RETURN 'stale'; END IF;
    UPDATE payment_intents SET state='pending',external_id=data->>'external_id',quote=data->'quote',note='' WHERE id=i.id;
    RETURN 'created';
 ELSIF job='simulate' AND ch.environment='sandbox' THEN
    UPDATE test_receipts SET payload=data->'response' WHERE intent_id=i.id AND command=(data->>'command')::uuid;
    IF NOT FOUND THEN RETURN 'stale'; END IF;
    IF data->>'scenario'='tamper' THEN UPDATE payment_intents SET note='invalid_signature' WHERE id=i.id; END IF;
    RETURN 'simulated';
 ELSIF job IN ('poll','cancel','expire') THEN
    IF job='expire' AND data->>'state' IN ('pending','confirming') THEN
      UPDATE payment_intents SET state='review',note='reconciling' WHERE id=i.id;
      UPDATE orders SET status='review' WHERE id=o.id;
      RETURN 'review';
    END IF;
    RETURN record_fact(i.id,i.channel_id,data);
 END IF;
 RAISE EXCEPTION 'invalid result' USING ERRCODE='22023';
END $$;
