-- Initiating a bank return is not proof of a debit. A signed debit may
-- precede the HTTP acknowledgement, so persist it independently of the lease.
ALTER TABLE payment_webhook_events ADD COLUMN debit jsonb;
CREATE FUNCTION record_bank_debit(ch uuid,event_key text,body_hash text,fact jsonb) RETURNS boolean
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
BEGIN
 IF NOT EXISTS(SELECT FROM payment_channels p WHERE p.id=ch AND p.kind='wise'
    AND p.environment='live' AND p.merchant=fact->>'merchant' AND p.settings->>'balance'=fact->>'balance')
    OR fact->>'currency' IS DISTINCT FROM 'USD' OR fact->>'transfer' !~ '^[0-9]{1,20}$'
    OR cents(fact->>'minor')<=0 OR length(event_key) NOT BETWEEN 1 AND 200 OR length(body_hash)<>64
 THEN RAISE EXCEPTION 'invalid debit' USING ERRCODE='42501'; END IF;
 INSERT INTO payment_webhook_events(channel_id,event_id,digest,lookup,outcome,debit)
 VALUES(ch,event_key,body_hash,fact->>'transfer','bank_debit',fact) ON CONFLICT DO NOTHING;
 RETURN FOUND;
END $$;
CREATE FUNCTION bank_debit_seen(rid uuid,token uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
 SELECT EXISTS(SELECT FROM refunds r JOIN orders o ON o.id=r.order_id JOIN receipts c ON c.order_id=o.id
   JOIN payment_webhook_events e ON o.channel_id=e.channel_id AND e.lookup=r.external_id
   WHERE r.id=rid AND r.lease=token AND r.lease_until>now() AND r.state='pending'
   AND c.provider='wise' AND c.environment='live' AND c.amount=r.external_due
   AND e.outcome='bank_debit' AND e.debit->>'minor'=r.external_due::text
   AND (e.debit->>'occurred_at')::timestamptz BETWEEN r.created_at-interval '1 minute' AND now()+interval '1 minute'
   AND (c.evidence->>'return_ref'='TRANSFER-'||r.external_id OR c.evidence->>'manual'='true'))
$$;

-- Keep existing receipts untouched. A new invoice records the terms of its
-- specific transaction in all supported locales.
UPDATE commerce_policy SET terms=jsonb_build_object('renew',terms,
 'purchase',jsonb_build_object('en','Activation follows confirmed payment.','zh-CN','收款确认后自动开通。','zh-TW','確認收款後自動開通。'),
 'topup',jsonb_build_object('en','A top-up credits the USD balance only.','zh-CN','充值仅计入美元余额。','zh-TW','儲值只計入美元餘額。'));
CREATE FUNCTION select_order_terms() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 NEW.terms=NEW.terms->NEW.kind;
 IF jsonb_typeof(NEW.terms) IS DISTINCT FROM 'object' THEN RAISE EXCEPTION 'missing terms'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER select_terms BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION select_order_terms();
