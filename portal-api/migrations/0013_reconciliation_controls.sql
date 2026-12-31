-- A delivery identifier is transport metadata. Re-sending identical signed
-- evidence under a fresh delivery identifier cannot start another lookup.
CREATE UNIQUE INDEX payment_event_evidence ON payment_webhook_events(channel_id,digest);
CREATE UNIQUE INDEX one_wise_proposal ON wise_reviews(order_id) WHERE state='proposed';
CREATE INDEX wise_transfer_lookup ON wise_reviews(transaction_id);

CREATE FUNCTION validate_proposal() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE ch payment_channels;
BEGIN
 SELECT pc.* INTO STRICT ch FROM payment_channels pc JOIN orders o ON o.channel_id=pc.id WHERE o.id=NEW.order_id;
 IF ch.kind<>'wise' OR NEW.transaction_id!~'^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$'
 OR NOT length(btrim(NEW.evidence)) BETWEEN 1 AND 200 THEN
    RAISE EXCEPTION 'missing evidence' USING ERRCODE='22023';
 END IF;
 IF ch.environment='live' THEN
    -- Wise incoming transfers use UUIDs. Canonicalize operator input before
    -- comparing it to the same identifier supplied by authenticated lookup.
    NEW.transaction_id=NEW.transaction_id::uuid::text;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended(ch.kind||ch.environment||ch.merchant||NEW.transaction_id,0));
 IF EXISTS(SELECT FROM receipts r WHERE r.provider=ch.kind AND r.environment=ch.environment
     AND r.merchant=ch.merchant AND r.transaction_id=NEW.transaction_id)
 OR EXISTS(SELECT FROM wise_reviews w JOIN orders o ON w.order_id=o.id JOIN payment_channels pc ON pc.id=o.channel_id
     WHERE w.state='proposed' AND pc.environment=ch.environment AND pc.merchant=ch.merchant
       AND w.transaction_id=NEW.transaction_id)
 OR EXISTS(SELECT FROM payment_exceptions e JOIN payment_channels pc ON pc.id=e.channel_id
     WHERE pc.environment=ch.environment AND pc.merchant=ch.merchant AND e.transaction_id=NEW.transaction_id
       AND (e.amount<>NEW.amount OR e.cause='recipient' OR (e.order_id IS NOT NULL AND e.order_id<>NEW.order_id)))
 THEN RAISE EXCEPTION 'claimed or mismatched receipt' USING ERRCODE='P4003'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER single_wise_claim BEFORE INSERT ON wise_reviews FOR EACH ROW EXECUTE FUNCTION validate_proposal();

CREATE FUNCTION unmatched_transfers(page_offset integer) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
 SELECT coalesce(jsonb_agg(row_data),'[]') FROM (
   SELECT jsonb_build_object('transaction_id',e.transaction_id,'amount',e.amount::text,
     'cause',e.cause,'order_id',e.order_id,'at',e.created_at,'recipient',ch.settings->>'balance') AS row_data
   FROM payment_exceptions e JOIN payment_channels ch ON e.channel_id=ch.id
   WHERE ch.kind='wise' AND NOT EXISTS(SELECT FROM receipts r WHERE r.environment=ch.environment
    AND r.provider=ch.kind AND r.merchant=ch.merchant AND r.transaction_id=e.transaction_id)
   ORDER BY e.id DESC LIMIT 50 OFFSET page_offset
 ) pending
$$;

-- A pending refund takes precedence over subsequent renewal admission. A
-- renewal already in flight blocks a reversal of its source service.
CREATE FUNCTION protect_term() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE s customer_services;
BEGIN
 IF TG_OP='INSERT' AND NEW.kind='renew' THEN
    SELECT * INTO STRICT s FROM customer_services WHERE id=NEW.service_id AND active FOR UPDATE;
    IF EXISTS(SELECT FROM orders o JOIN order_items l ON o.id=l.order_id WHERE
       (l.id=s.line_id OR o.service_id=s.id) AND
       (o.status='refunding' OR (o.status='refunded' AND EXISTS(
        SELECT FROM fulfillment_jobs j WHERE j.order_id=o.id AND j.revoke AND j.state<>'done'))))
    THEN RAISE EXCEPTION 'reversal pending' USING ERRCODE='P4003'; END IF;
 ELSIF TG_OP='UPDATE' AND NEW.status='refunding' AND OLD.status<>'refunding' THEN
    FOR s IN SELECT cs.* FROM customer_services cs JOIN order_items l ON l.id=cs.line_id
      WHERE l.order_id=NEW.id OR cs.id=NEW.service_id ORDER BY cs.id FOR UPDATE OF cs LOOP
      IF EXISTS(SELECT FROM orders o WHERE o.service_id=s.id AND o.id<>NEW.id
         AND o.status IN ('pending','processing','review','paid','refunding'))
      OR (NEW.kind='purchase' AND s.revision>1)
      THEN RAISE EXCEPTION 'term in use' USING ERRCODE='P4003'; END IF;
    END LOOP;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER serialize_term BEFORE INSERT OR UPDATE OF status ON orders FOR EACH ROW EXECUTE FUNCTION protect_term();

CREATE FUNCTION protect_order_quote() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF (to_jsonb(NEW)-ARRAY['status','paid_at','revision','refunded','wallet_refunded']) IS DISTINCT FROM
    (to_jsonb(OLD)-ARRAY['status','paid_at','revision','refunded','wallet_refunded'])
    OR (OLD.paid_at IS NOT NULL AND NEW.paid_at IS DISTINCT FROM OLD.paid_at)
    OR NEW.refunded<OLD.refunded OR NEW.wallet_refunded<OLD.wallet_refunded
 THEN RAISE EXCEPTION 'immutable quote' USING ERRCODE='42501'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_order_quote BEFORE UPDATE ON orders FOR EACH ROW EXECUTE FUNCTION protect_order_quote();
