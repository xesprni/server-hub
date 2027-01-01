-- A pre-commerce session cannot prove ownership at either entry point.
UPDATE sessions SET revoked=true WHERE shop_proof IS NULL AND NOT revoked;
ALTER TABLE shop_requests ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();
-- Keep financial idempotency records indefinitely. Cart-only keys can be
-- archived separately after the client replay window.
CREATE INDEX cart_request_age ON shop_requests(created_at)
 WHERE operation IN ('add','quantity','remove','clear');

-- Match the auth repository lock order. Never upgrade a shared session
-- lock for the minute heartbeat: two parallel readers can both need it.
CREATE FUNCTION shop_reader(proof bytea) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c uuid; sid uuid;
BEGIN
 SELECT u.id,s.id INTO c,sid FROM customers u JOIN sessions s ON s.customer_id=u.id
 WHERE s.shop_proof=sha256(proof) AND u.verified AND NOT u.frozen FOR SHARE OF u;
 UPDATE sessions SET last_seen=clock_timestamp()
 WHERE id=sid AND NOT revoked AND expires_at>clock_timestamp()
   AND last_seen>clock_timestamp()-interval '30 minutes' AND last_seen<now()-interval '1 minute';
 PERFORM 1 FROM sessions WHERE id=sid AND customer_id=c AND shop_proof=sha256(proof)
   AND NOT revoked AND expires_at>clock_timestamp()
   AND last_seen>clock_timestamp()-interval '30 minutes' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='P4002'; END IF;
 RETURN c;
END $$;

CREATE OR REPLACE FUNCTION shop_read(proof bytea,op text,arg jsonb) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE c uuid; result jsonb; offset_n integer; ord orders;
BEGIN
 c=shop_reader(proof);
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
