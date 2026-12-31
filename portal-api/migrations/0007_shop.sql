CREATE FUNCTION receipt_view(o orders,internal boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',o.id,'kind',o.kind,'status',o.status,'created_at',o.created_at,'paid_at',o.paid_at,
 'currency',o.currency,'expires_at',o.expires_at,'wallet',o.wallet::text,'external',o.external_due::text,
 'total',o.total::text,'refunded',o.refunded::text,'wallet_refunded',o.wallet_refunded::text,'revision',o.revision,
 'locale',o.locale,'terms',o.terms,'brand',o.brand-ARRAY['mail','prefix'],'channel',ch.kind,
 'sandbox',ch.environment='sandbox','service_id',o.service_id,'reference',i.reference,
 'payment',i.state,'note',i.note,'asset',i.asset,'network',i.network,'quote_until',i.quote_until,
 'quote',CASE WHEN internal THEN '{}'::jsonb ELSE i.quote END,'job',j.state,'job_error',j.error_code,
 'items',coalesce((SELECT jsonb_agg(jsonb_build_object('offer',public_offer(l.snapshot),
 'wallet',l.wallet::text,'external',l.external_due::text,'quantity',l.quantity,'price',l.price::text) ORDER BY l.id)
 FROM order_items l WHERE l.order_id=o.id),'[]'::jsonb))
 || CASE WHEN internal THEN jsonb_build_object('customer_id',o.customer_id,'attempts',j.attempts,
 'merchant',ch.merchant,'recipient',ch.settings->>'balance','transaction_id',r.transaction_id,
 'reviews',coalesce((SELECT jsonb_agg(to_jsonb(w)-'amount'||jsonb_build_object('minor',w.amount::text)) FROM wise_reviews w WHERE w.order_id=o.id),'[]'))
 ELSE '{}' END
 FROM payment_channels ch LEFT JOIN payment_intents i ON i.order_id=o.id
 LEFT JOIN fulfillment_jobs j ON j.order_id=o.id LEFT JOIN receipts r ON r.order_id=o.id WHERE ch.id=o.channel_id
$$;

CREATE FUNCTION shop_read(proof bytea,op text,arg jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE c uuid; result jsonb; offset_n integer; ord orders;
BEGIN
 c=shop_actor(proof);
 offset_n=cents(coalesce(arg->>'offset','0'))::integer;
 IF op='cart' THEN RETURN cart_view(c);
 ELSIF op='order' THEN
   SELECT * INTO ord FROM orders WHERE id=(arg->>'id')::uuid AND customer_id=c;
   IF NOT FOUND THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
   RETURN receipt_view(ord,false);
 ELSIF op='orders' THEN
   SELECT jsonb_agg(row_data) INTO result FROM (
    SELECT receipt_view(o,false) AS row_data FROM orders o WHERE customer_id=c
    AND (nullif(arg->>'status','') IS NULL OR o.status=arg->>'status')
    AND (nullif(arg->>'kind','') IS NULL OR o.kind=arg->>'kind')
    ORDER BY created_at DESC,id LIMIT 20 OFFSET offset_n) q;
 ELSIF op='services' THEN
   SELECT jsonb_agg(row_data) INTO result FROM (
    SELECT jsonb_build_object('id',s.id,'offer',public_offer(s.snapshot),'expires_at',s.expires_at,
    'active',s.active,'order_id',i.order_id,'revision',s.revision) AS row_data
    FROM customer_services s JOIN order_items i ON i.id=s.line_id
    WHERE s.customer_id=c ORDER BY s.expires_at DESC,s.id LIMIT 20 OFFSET offset_n) q;
 ELSIF op='wallet' THEN
    RETURN jsonb_build_object('available',coalesce((SELECT available FROM wallet_accounts WHERE customer_id=c),0)::text,
     'held',coalesce((SELECT held FROM wallet_accounts WHERE customer_id=c),0)::text,'currency','USD',
     'channels',coalesce((SELECT jsonb_agg(jsonb_build_object('kind',kind,'sandbox',environment='sandbox','pairs',settings->'pairs') ORDER BY kind)
     FROM payment_channels WHERE current_version AND enabled AND (environment<>'sandbox' OR arg->>'local'='true')),'[]'));
 ELSIF op='ledger' THEN
    SELECT jsonb_agg(row_data) INTO result FROM (
      SELECT jsonb_build_object('id',id::text,'order_id',order_id,'at',created_at,'kind',kind,
      'minor',(CASE WHEN debit='available' THEN -amount WHEN credit='available' THEN amount ELSE 0 END)::text,
      'held_delta',(CASE WHEN debit='held' THEN -amount WHEN credit='held' THEN amount ELSE 0 END)::text,
      'available',available_after::text,'held',held_after::text) AS row_data
      FROM wallet_ledger WHERE customer_id=c AND (debit IN ('held','available') OR credit IN ('held','available'))
      AND (nullif(arg->>'kind','') IS NULL OR kind=arg->>'kind') ORDER BY id DESC LIMIT 20 OFFSET offset_n) q;
 ELSE RAISE EXCEPTION 'bad command' USING ERRCODE='22023'; END IF;
 RETURN coalesce(result,'[]');
END $$;

CREATE FUNCTION shop_write(proof bytea,op text,arg jsonb,idem uuid) RETURNS jsonb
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
          UPDATE payment_intents SET state='canceling',note='cancel',next_at=now() WHERE id=i.id;
       ELSIF op='resume' THEN
          UPDATE payment_intents SET next_at=now() WHERE id=i.id;
       ELSE RAISE EXCEPTION 'processing' USING ERRCODE='P4003'; END IF;
    END IF;
    result_data=jsonb_build_object('id',ord.id);
 ELSE RAISE EXCEPTION 'unknown' USING ERRCODE='22023'; END IF;
 INSERT INTO shop_requests VALUES(c,op,idem,fingerprint,result_data);
 RETURN result_data;
END $$;
