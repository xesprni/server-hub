CREATE FUNCTION current_offer(sku uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('sku_id',s.id,'product_id',p.id,'slug',p.slug,'translations',p.translations,
   'revision',p.revision,'months',s.months,'minor',s.minor::text,'group_code',l.group_code,
   'routing_id',l.routing_id,'routing_revision',l.routing_revision,'devices',l.devices,'quota_gb',l.quota_gb,
   'period_days',l.period_days,'mbps',l.mbps,'regions',l.regions,'clients',l.clients)
 FROM products p JOIN plans l ON l.product_id=p.id JOIN skus s ON s.plan_id=l.id
 WHERE s.id=sku AND p.listed AND s.currency='USD'
$$;

CREATE FUNCTION public_offer(offer jsonb) RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
 SELECT (offer-'group_code'-'routing_id'-'routing_revision') || jsonb_build_object('routing',offer->>'routing_id' IS NOT NULL)
$$;
CREATE FUNCTION cart_view(c uuid) RETURNS jsonb LANGUAGE sql STABLE AS $$
 WITH items AS (
   SELECT i.sku_id,i.quantity,current_offer(i.sku_id) AS offer FROM cart_items i WHERE i.customer_id=c
 )
 SELECT jsonb_build_object('items',coalesce(jsonb_agg(jsonb_build_object('sku_id',sku_id,'quantity',quantity,
 'offer',public_offer(offer)) ORDER BY sku_id),'[]'),'total',coalesce(sum((offer->>'minor')::bigint*quantity),0)::text,
 'version',encode(sha256(convert_to(coalesce(jsonb_agg(to_jsonb(items) ORDER BY sku_id)::text,'[]'),'UTF8')),'hex')) FROM items
$$;
CREATE FUNCTION cart_change(c uuid,op text,arg jsonb) RETURNS jsonb LANGUAGE plpgsql AS $$
DECLARE sku uuid; info jsonb; qty integer; cap integer;
BEGIN
 SELECT max_units INTO cap FROM commerce_policy;
 IF op='clear' THEN DELETE FROM cart_items WHERE customer_id=c;
 ELSE
  sku=(arg->>'sku_id')::uuid;
  IF op='remove' THEN
   DELETE FROM cart_items WHERE customer_id=c AND sku_id=sku;
   IF NOT FOUND THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
  ELSE
   qty=cents(arg->>'quantity')::integer;
   info=current_offer(sku);
   IF info IS NULL OR qty NOT BETWEEN 1 AND cap THEN RAISE EXCEPTION 'invalid item' USING ERRCODE='22023'; END IF;
   IF op='add' THEN
     INSERT INTO cart_items(customer_id,product_id,sku_id,quantity) VALUES(c,(info->>'product_id')::uuid,sku,qty)
     ON CONFLICT(customer_id,sku_id) DO UPDATE SET quantity=cart_items.quantity+excluded.quantity;
   ELSIF op='quantity' THEN
     UPDATE cart_items SET quantity=qty WHERE customer_id=c AND sku_id=sku;
     IF NOT FOUND THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
   ELSE RAISE EXCEPTION 'unknown action' USING ERRCODE='22023';
   END IF;
   IF (SELECT sum(quantity) FROM cart_items WHERE customer_id=c)>cap THEN RAISE EXCEPTION 'cart limit' USING ERRCODE='22023'; END IF;
  END IF;
 END IF;
 RETURN cart_view(c);
END $$;

CREATE FUNCTION create_checkout(c uuid,arg jsonb,local_only boolean) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE
 cfg commerce_policy; ord orders; ch payment_channels; acct wallet_accounts; svc customer_services;
 info jsonb; line jsonb; lines jsonb='[]'; basket jsonb; brand_snapshot jsonb;
 units integer=0; qty integer; total_cents bigint=0; balance_cents bigint; part bigint; previous bigint=0;
 cumulative bigint=0; allocated bigint; currency_pair text; sku uuid; active_locale text;
BEGIN
 SELECT * INTO STRICT cfg FROM commerce_policy;
 SELECT locale INTO active_locale FROM customers WHERE id=c;
 SELECT config||jsonb_build_object('revision',revision,'receipt',coalesce(nullif(config->>'receipt',''),config->>'name'))
 INTO STRICT brand_snapshot FROM publications JOIN brand_versions ON version_id=brand_versions.id
 ORDER BY revision DESC LIMIT 1;
 IF arg->>'kind'='topup' THEN
   total_cents=cents(arg->>'minor');
 ELSIF arg->>'kind' IN ('purchase','renew') THEN
   IF arg->>'kind'='renew' THEN
     SELECT * INTO svc FROM customer_services WHERE id=(arg->>'service_id')::uuid AND customer_id=c AND active FOR UPDATE;
     IF NOT FOUND THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
   END IF;
   IF arg->>'source'='cart' THEN
     IF arg->>'kind'<>'purchase' THEN RAISE EXCEPTION 'purchase only' USING ERRCODE='22023'; END IF;
     basket=cart_view(c);
     IF arg->>'version' IS DISTINCT FROM basket->>'version' THEN RAISE EXCEPTION 'stale cart' USING ERRCODE='P4003'; END IF;
   ELSE basket=jsonb_build_object('items',jsonb_build_array(arg)); END IF;
   FOR line IN SELECT value FROM jsonb_array_elements(basket->'items') ORDER BY value->>'sku_id' LOOP
     sku=(line->>'sku_id')::uuid;
     qty=cents(line->>'quantity')::integer;
     units=units+qty;
     IF qty<1 OR units>cfg.max_units THEN RAISE EXCEPTION 'quantity' USING ERRCODE='22023'; END IF;
     -- Lock the published product before rereading the current SKU and plan.
     PERFORM p.id FROM products p JOIN plans l ON l.product_id=p.id JOIN skus s ON s.plan_id=l.id
       WHERE s.id=sku AND p.listed FOR SHARE OF p;
     info=current_offer(sku);
     IF info IS NULL OR info->>'revision' IS DISTINCT FROM coalesce(line->'offer'->>'revision',line->>'revision') THEN
       RAISE EXCEPTION 'changed offer' USING ERRCODE='P4003';
     END IF;
     IF svc.id IS NOT NULL AND (qty<>1 OR svc.product_id<>(info->>'product_id')::uuid OR
       (svc.snapshot-ARRAY['sku_id','months','minor','revision','translations','quantity']) IS DISTINCT FROM
       (info-ARRAY['sku_id','months','minor','revision','translations','quantity'])) THEN
        RAISE EXCEPTION 'renewal terms changed' USING ERRCODE='P4003';
     END IF;
     total_cents=total_cents+cents(info->>'minor')*qty;
     lines=lines||jsonb_build_array(info||jsonb_build_object('quantity',qty));
   END LOOP;
 ELSE RAISE EXCEPTION 'unknown kind' USING ERRCODE='22023'; END IF;
 IF total_cents NOT BETWEEN 1 AND cfg.max_order OR total_cents<>cents(arg->>'expected_total') THEN
   RAISE EXCEPTION 'price changed' USING ERRCODE='P4003';
 END IF;
 balance_cents=cents(coalesce(arg->>'wallet','0'));
 IF balance_cents>total_cents OR (arg->>'kind'='topup' AND balance_cents>0)
 THEN RAISE EXCEPTION 'wallet allocation' USING ERRCODE='22023'; END IF;
 SELECT * INTO ch FROM payment_channels WHERE kind=arg->>'channel' AND current_version AND enabled FOR SHARE;
 IF NOT FOUND OR (ch.kind='balance')<>(balance_cents=total_cents) OR (ch.environment='sandbox' AND NOT local_only)
 THEN RAISE EXCEPTION 'invalid channel' USING ERRCODE='22023'; END IF;
 IF ch.kind='crypto' THEN
    currency_pair=(arg->>'asset')||':'||(arg->>'network');
    IF currency_pair IS NULL OR NOT coalesce((ch.settings->'pairs') ? currency_pair,false) THEN
       RAISE EXCEPTION 'unsupported network' USING ERRCODE='22023';
    END IF;
 END IF;
 IF balance_cents>0 THEN
    PERFORM 1 FROM payment_channels WHERE kind='balance' AND current_version AND enabled FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'disabled' USING ERRCODE='P4003'; END IF;
 END IF;
 acct=wallet_lock(c);
 IF acct.available<balance_cents THEN RAISE EXCEPTION 'balance' USING ERRCODE='P4001'; END IF;
 INSERT INTO orders(customer_id,kind,status,total,wallet,external_due,channel_id,brand,locale,terms,expires_at,service_id)
 VALUES(c,arg->>'kind','pending',total_cents,balance_cents,total_cents-balance_cents,ch.id,brand_snapshot,active_locale,cfg.terms,
 clock_timestamp()+make_interval(secs=>CASE WHEN ch.kind='crypto' THEN 900 ELSE cfg.expires_seconds END),svc.id)
 RETURNING * INTO ord;
 FOR info IN SELECT value FROM jsonb_array_elements(lines) LOOP
   qty=(info->>'quantity')::integer;
   part=qty*cents(info->>'minor');
   cumulative=cumulative+part;
   allocated=div(cumulative::numeric*balance_cents,total_cents)::bigint-previous;
   previous=previous+allocated;
   INSERT INTO order_items(order_id,product_id,sku_id,months,quantity,price,wallet,external_due,snapshot)
   VALUES(ord.id,(info->>'product_id')::uuid,(info->>'sku_id')::uuid,(info->>'months')::integer,qty,
   cents(info->>'minor'),allocated,part-allocated,info);
 END LOOP;
 IF ord.kind<>'topup' AND (previous<>balance_cents OR cumulative<>total_cents) THEN RAISE EXCEPTION 'allocation'; END IF;
 IF ch.kind='balance' THEN PERFORM mark_paid(ord,NULL,'{}');
 ELSE
   PERFORM post_pair(c,ord.id,ord.id||':hold','hold','available','held',balance_cents);
   INSERT INTO payment_intents(order_id,channel_id,reference,state,asset,network,quote_until)
   VALUES(ord.id,ch.id,upper(substr(replace(ord.id::text,'-',''),1,16)),'queued',
    CASE WHEN ch.kind='crypto' THEN arg->>'asset' END,CASE WHEN ch.kind='crypto' THEN arg->>'network' END,ord.expires_at);
 END IF;
 IF arg->>'source'='cart' THEN DELETE FROM cart_items WHERE customer_id=c; END IF;
 PERFORM checkout_event(ord.id,'created');
 RETURN ord.id;
END $$;
