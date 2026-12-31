CREATE FUNCTION shop_admin(op text,arg jsonb,actor_name text,allowed_groups text[],unrestricted boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE o orders; i payment_intents; ch payment_channels; item jsonb; n bigint; rid uuid; decision text;
 result jsonb; review wise_reviews; c uuid; key text; v bigint; sign_op text; row_id uuid;
BEGIN
 IF op IN ('channels.read','channels.write') THEN
   IF NOT unrestricted THEN RAISE EXCEPTION 'global role required' USING ERRCODE='42501'; END IF;
   IF op='channels.read' THEN
     RETURN (SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'merchant',merchant,'enabled',enabled,
       'environment',environment,'version',version,'settings',settings,'configured',credential<>'') ORDER BY kind)
       FROM payment_channels WHERE current_version);
   END IF;
   key=arg->>'kind';
   PERFORM pg_advisory_xact_lock(hashtextextended('channel:'||key,0));
   SELECT * INTO ch FROM payment_channels WHERE kind=key AND current_version FOR UPDATE;
   v=coalesce(ch.version,0);
   IF v<>(arg->>'expected')::bigint THEN RAISE EXCEPTION 'version' USING ERRCODE='P4003'; END IF;
   IF arg->>'cipher' IS NULL AND key<>'balance' AND (ch.id IS NULL OR ch.merchant IS DISTINCT FROM arg->>'merchant'
      OR ch.environment IS DISTINCT FROM arg->>'environment') THEN RAISE EXCEPTION 'rekey' USING ERRCODE='22023'; END IF;
   UPDATE payment_channels SET current_version=false WHERE id=ch.id;
   INSERT INTO payment_channels(kind,merchant,environment,enabled,version,settings,credential,hook_secret,key_id)
   VALUES(key,arg->>'merchant',arg->>'environment',(arg->>'enabled')::boolean,v+1,arg->'settings',
     coalesce(arg->>'cipher',ch.credential),coalesce(arg->>'verifier',ch.hook_secret),coalesce(arg->>'key_id',ch.key_id))
   RETURNING id INTO row_id;
   RETURN jsonb_build_object('id',row_id,'version',v+1);
 ELSIF op='wallet.adjust' THEN
   IF NOT unrestricted THEN RAISE EXCEPTION 'global role required' USING ERRCODE='42501'; END IF;
   c=(arg->>'resource')::uuid;
   PERFORM 1 FROM customers WHERE id=c AND verified FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
   n=cents(arg->>'minor'); sign_op=arg->>'direction';
   IF n=0 OR sign_op NOT IN ('credit','debit') OR n>(SELECT max_order FROM commerce_policy) THEN RAISE EXCEPTION 'invalid adjustment' USING ERRCODE='22023'; END IF;
   PERFORM post_pair(c,NULL,'adjust:'||actor_name||':'||(arg->>'key_hash'),'adjust',
     CASE WHEN sign_op='credit' THEN 'adjustments' ELSE 'available' END,
     CASE WHEN sign_op='credit' THEN 'available' ELSE 'adjustments' END,n);
   RETURN jsonb_build_object('id',c);
 ELSIF op IN ('orders.read','wise.read') THEN
   SELECT jsonb_agg(data) INTO result FROM (
    SELECT receipt_view(p,true) AS data FROM orders p JOIN payment_channels pc ON pc.id=p.channel_id
    WHERE (op<>'wise.read' OR pc.kind='wise') AND (nullif(arg->>'status','') IS NULL OR p.status=arg->>'status')
      AND (nullif(arg->>'kind','') IS NULL OR p.kind=arg->>'kind')
      AND (unrestricted OR (p.kind<>'topup' AND NOT EXISTS(SELECT FROM order_items l WHERE l.order_id=p.id AND NOT (l.snapshot->>'group_code'=ANY(allowed_groups)))))
    ORDER BY p.created_at DESC,p.id LIMIT 50 OFFSET cents(coalesce(arg->>'offset','0'))
   ) q;
   RETURN coalesce(result,'[]');
 END IF;
 SELECT * INTO o FROM orders WHERE id=(arg->>'resource')::uuid FOR UPDATE;
 IF NOT FOUND OR NOT (unrestricted OR (o.kind<>'topup' AND NOT EXISTS(
    SELECT FROM order_items l WHERE l.order_id=o.id AND NOT (l.snapshot->>'group_code'=ANY(allowed_groups)))))
    THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
 IF op='orders.detail' THEN RETURN receipt_view(o,true); END IF;
 IF o.revision<>(arg->>'expected')::bigint THEN RAISE EXCEPTION 'state changed' USING ERRCODE='P4003'; END IF;
 IF op='orders.retry' THEN
   UPDATE fulfillment_jobs SET state='ready',created_at=now(),next_at=now(),lease=NULL,error_code=''
   WHERE order_id=o.id AND state IN ('retry','alert') AND ((NOT revoke AND o.status='paid') OR (revoke AND o.status='refunded'));
   IF NOT FOUND THEN RAISE EXCEPTION 'not retryable' USING ERRCODE='P4003'; END IF;
   UPDATE orders SET revision=revision+1 WHERE id=o.id;
   PERFORM checkout_event(o.id,'retry');
 ELSIF op='orders.refund' THEN
   rid=request_refund(o,cents(arg->>'minor'),actor_name,arg->>'reason');
   IF EXISTS(SELECT FROM refunds WHERE id=rid AND external_due=0) THEN PERFORM complete_refund(rid,'succeeded','internal'); END IF;
 ELSIF op IN ('wise.propose','wise.approve','wise.reject') THEN
   SELECT * INTO STRICT ch FROM payment_channels WHERE id=o.channel_id;
   IF ch.kind<>'wise' OR o.status NOT IN ('pending','processing','review') THEN RAISE EXCEPTION 'closed' USING ERRCODE='P4003'; END IF;
   SELECT * INTO STRICT i FROM payment_intents WHERE order_id=o.id FOR UPDATE;
   IF op='wise.propose' THEN
     IF cents(arg->>'minor')<>o.external_due OR arg->>'reference' IS DISTINCT FROM i.reference
        OR arg->>'recipient' IS DISTINCT FROM ch.settings->>'balance' OR arg->>'currency' IS DISTINCT FROM 'USD'
        OR length(arg->>'evidence') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'proof' USING ERRCODE='22023'; END IF;
     INSERT INTO wise_reviews(order_id,transaction_id,amount,evidence,proposer)
       VALUES(o.id,arg->>'transaction_id',o.external_due,arg->>'evidence',actor_name) RETURNING id INTO rid;
     UPDATE orders SET status='review',revision=revision+1 WHERE id=o.id;
     UPDATE payment_intents SET state='review',note='manual' WHERE id=i.id;
   ELSE
     SELECT * INTO STRICT review FROM wise_reviews WHERE id=(arg->>'review_id')::uuid AND order_id=o.id AND state='proposed' FOR UPDATE;
     IF review.proposer=actor_name THEN RAISE EXCEPTION 'self approval' USING ERRCODE='42501'; END IF;
     IF op='wise.approve' THEN
       decision=record_fact(i.id,ch.id,jsonb_build_object('merchant',ch.merchant,'environment',ch.environment,
        'provider','wise','balance',ch.settings->>'balance','currency','USD','transaction',review.transaction_id,
        'amount',review.amount::text,'state','paid','reference',i.reference,'at',now()),true);
       IF decision<>'settled' THEN RAISE EXCEPTION 'duplicate receipt' USING ERRCODE='P4003'; END IF;
     END IF;
     UPDATE wise_reviews SET state=CASE WHEN op='wise.approve' THEN 'approved' ELSE 'rejected' END,reviewer=actor_name WHERE id=review.id;
   END IF;
 ELSE RAISE EXCEPTION 'unsupported' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('id',o.id,'operation_id',rid);
END $$;
