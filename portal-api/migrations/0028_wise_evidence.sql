CREATE OR REPLACE FUNCTION record_bank_debit(ch uuid,event_key text,body_hash text,fact jsonb) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM payment_channels p WHERE p.id=ch AND p.kind='wise'
    AND p.environment='live' AND p.merchant=fact->>'merchant' AND p.settings->>'balance'=fact->>'balance')
    OR fact->>'currency' IS DISTINCT FROM 'USD' OR fact->>'transfer' !~ '^[0-9]{1,20}$'
    OR cents(fact->>'minor')<=0 OR length(event_key) NOT BETWEEN 1 AND 200 OR length(body_hash)<>64
 THEN RAISE EXCEPTION 'invalid debit' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('return:'||(fact->>'merchant')||':'||(fact->>'transfer'),0));
 INSERT INTO payment_webhook_events(channel_id,event_id,digest,lookup,outcome,debit)
 VALUES(ch,event_key,body_hash,fact->>'transfer','bank_debit',fact) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
CREATE OR REPLACE FUNCTION verify_return(r refunds,ref text,actual bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c receipts; anchor text; matches boolean;
BEGIN
 IF actual IS NULL OR actual<=0 OR actual>999999999999999 OR ref IS NULL OR ref!~'^[a-zA-Z0-9_.-]{1,180}$'
    OR (r.external_id IS NOT NULL AND ref<>r.external_id) THEN
   RAISE EXCEPTION 'invalid debit' USING ERRCODE='22023';
 END IF;
 SELECT * INTO STRICT c FROM receipts WHERE order_id=r.order_id;
 IF c.provider='wise' THEN
   anchor=substring(c.evidence->>'return_ref' FROM '^TRANSFER-([0-9]+)$');
   IF anchor IS NOT NULL AND ref IS DISTINCT FROM anchor OR
      (c.environment='live' AND (ref !~ '^[0-9]{1,20}$' OR
       (anchor IS NULL AND r.external_id IS NULL AND c.evidence->>'manual' IS DISTINCT FROM 'true')))
     THEN RAISE EXCEPTION 'inconsistent reference' USING ERRCODE='22023'; END IF;
   r.external_id=ref;
   -- Serialize with the verified callback, including across channel revisions.
   PERFORM pg_advisory_xact_lock(hashtextextended('return:'||c.merchant||':'||ref,0));
   SELECT bool_and(minor=actual) INTO matches FROM return_debits(r);
   IF matches IS FALSE OR (r.observed IS NOT NULL AND actual<>r.observed) THEN
     RAISE EXCEPTION 'conflicting bank debit' USING ERRCODE='P4016';
   END IF;
   IF matches IS NULL AND abs(actual::numeric-r.external_due)>least(10000,greatest(100,r.external_due/5)) THEN
     RAISE EXCEPTION 'bank evidence required' USING ERRCODE='P4015';
   END IF;
 ELSIF actual IS DISTINCT FROM r.external_due THEN RAISE EXCEPTION 'invalid difference' USING ERRCODE='22023';
 END IF;
END $$;

-- Keep late, unreferenced facts visible even after manual approval.
CREATE OR REPLACE FUNCTION unmatched_transfers(page_offset integer) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
 SELECT coalesce(jsonb_agg(row_data),'[]') FROM (
   SELECT jsonb_build_object('transaction_id',e.transaction_id,'amount',e.amount::text,
     'cause',CASE WHEN r.order_id IS NULL THEN e.cause ELSE 'contradiction' END,'order_id',coalesce(e.order_id,r.order_id),'at',e.created_at,'recipient',ch.settings->>'balance') AS row_data
   FROM payment_exceptions e JOIN payment_channels ch ON e.channel_id=ch.id
   LEFT JOIN receipts r ON r.environment=ch.environment
    AND r.provider=ch.kind AND r.merchant=ch.merchant AND r.transaction_id=e.transaction_id
   WHERE ch.kind='wise' AND e.resolved_at IS NULL AND (r.order_id IS NULL OR e.order_id IS NULL)
   ORDER BY e.id DESC LIMIT 50 OFFSET page_offset
 ) pending
$$;
