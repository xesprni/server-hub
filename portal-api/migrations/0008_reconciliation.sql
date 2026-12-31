-- Only verified, authenticated lookups may call this gate. Incoming events are
-- wakeups. The browser cannot supply an observed value or a receipt identifier.
CREATE TABLE payment_exceptions (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, channel_id uuid NOT NULL REFERENCES payment_channels,
 transaction_id text NOT NULL, order_id uuid REFERENCES orders, cause text NOT NULL,
 amount bigint NOT NULL CHECK(amount>=0), created_at timestamptz NOT NULL DEFAULT now(),
 UNIQUE(channel_id,transaction_id,cause)
);
CREATE FUNCTION record_fact(payment uuid,channel uuid,f jsonb,manual boolean DEFAULT false)
 RETURNS text LANGUAGE plpgsql AS $$
DECLARE ch payment_channels; i payment_intents; o orders; amount_due bigint;
        decision text=f->>'state'; source_id text=f->>'transaction'; issue text;
BEGIN
 SELECT * INTO STRICT ch FROM payment_channels WHERE id=channel;
 amount_due=cents(f->>'amount');
 IF source_id IS NULL OR length(source_id) NOT BETWEEN 1 AND 180 OR
    f->>'merchant' IS DISTINCT FROM ch.merchant OR f->>'environment' IS DISTINCT FROM ch.environment OR
    f->>'currency' IS DISTINCT FROM 'USD' OR f->>'provider' IS DISTINCT FROM ch.kind THEN
    RETURN 'invalid_identity';
 END IF;
 IF payment IS NULL AND ch.kind='wise' THEN
    SELECT id INTO payment FROM payment_intents WHERE channel_id=channel AND reference=f->>'reference';
 END IF;
 SELECT * INTO o FROM orders WHERE id=(SELECT order_id FROM payment_intents WHERE id=payment AND channel_id=channel) FOR UPDATE;
 IF NOT FOUND THEN
    INSERT INTO payment_exceptions(channel_id,transaction_id,cause,amount)
      VALUES(channel,source_id,'unmatched',amount_due) ON CONFLICT DO NOTHING;
    RETURN 'unmatched';
 END IF;
 SELECT * INTO STRICT i FROM payment_intents WHERE id=payment FOR UPDATE;
 -- Distinct notifications and manual reconciliation serialize on the economic fact.
 PERFORM pg_advisory_xact_lock(hashtextextended(ch.kind||ch.environment||ch.merchant||source_id,0));
 IF EXISTS(SELECT FROM receipts WHERE provider=ch.kind AND environment=ch.environment
    AND merchant=ch.merchant AND transaction_id=source_id) THEN RETURN 'duplicate'; END IF;
 IF decision IN ('pending','confirming') THEN
   IF i.state='pending' AND decision='confirming' AND o.status='pending' THEN
    UPDATE payment_intents SET state='confirming' WHERE id=i.id;
    UPDATE orders SET status='processing',revision=revision+1 WHERE id=o.id;
   END IF;
   RETURN 'waiting';
 END IF;
 IF decision IN ('failed','expired','canceled') THEN
   IF o.status IN ('pending','processing') AND i.state NOT IN ('review','succeeded') AND
     (ch.kind='wise' OR i.external_id=f->>'external_id') THEN
       PERFORM close_unpaid(o,decision);
       RETURN decision;
   END IF;
   RETURN 'superseded';
 END IF;
 IF decision IS DISTINCT FROM 'paid' THEN issue='review';
 ELSIF o.paid_at IS NOT NULL OR o.status IN ('failed','expired','canceled') THEN issue='closed';
 ELSIF f->>'reference' IS DISTINCT FROM i.reference THEN issue='reference';
 ELSIF amount_due<>o.external_due THEN issue='amount';
 ELSIF NOT manual AND (f->>'at' IS NULL OR (f->>'at')::timestamptz>o.expires_at
    OR (f->>'at')::timestamptz < o.created_at-interval '5 minutes') THEN issue='late';
 ELSIF ch.kind<>'wise' AND (i.external_id IS NULL OR i.external_id IS DISTINCT FROM f->>'external_id') THEN issue='intent';
 ELSIF ch.kind='crypto' AND (i.asset IS DISTINCT FROM f->>'asset' OR i.network IS DISTINCT FROM f->>'network'
    OR i.quote->>'atoms' IS DISTINCT FROM f->>'atoms' OR i.quote->>'address' IS DISTINCT FROM f->>'address'
    OR f->>'final' IS DISTINCT FROM 'true') THEN issue='chain';
 ELSIF ch.kind='wise' AND f->>'balance' IS DISTINCT FROM ch.settings->>'balance' THEN issue='recipient';
 END IF;
 IF issue IS NOT NULL THEN
    INSERT INTO payment_exceptions(channel_id,transaction_id,order_id,cause,amount)
      VALUES(channel,source_id,o.id,issue,amount_due) ON CONFLICT DO NOTHING;
    IF o.paid_at IS NULL AND o.status IN ('pending','processing','review') THEN
      UPDATE orders SET status='review',revision=revision+1 WHERE id=o.id;
      UPDATE payment_intents SET state='review',note=issue WHERE id=i.id;
    END IF;
    RETURN issue;
 END IF;
 PERFORM mark_paid(o,source_id,jsonb_build_object('manual',manual,'at',f->>'at','return_ref',f->>'return_ref'));
 RETURN 'settled';
END $$;

CREATE FUNCTION request_refund(o orders,n bigint,actor_name text,why text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE target bigint; wallet_part bigint; rid uuid=gen_random_uuid(); j fulfillment_jobs;
BEGIN
 IF o.status NOT IN ('paid','fulfilled') OR n<=0 OR n>o.total-o.refunded OR
     (o.status='paid' AND n<>o.total) THEN RAISE EXCEPTION 'invalid refund' USING ERRCODE='P4003'; END IF;
 -- Floor cumulative wallet share; the final leg absorbs all remaining cents.
 target=div((o.refunded+n)::numeric*o.wallet,o.total)::bigint;
 wallet_part=target-o.wallet_refunded;
 IF o.kind='topup' THEN
   PERFORM post_pair(o.customer_id,o.id,rid||':reserve','hold','available','held',n);
 ELSE
   SELECT * INTO j FROM fulfillment_jobs WHERE order_id=o.id FOR UPDATE;
   IF j.state='leased' AND j.lease_until>now() THEN RAISE EXCEPTION 'delivery active' USING ERRCODE='P4003'; END IF;
   IF o.kind='renew' AND j.state='done' AND NOT EXISTS(
     SELECT FROM customer_services WHERE id=o.service_id AND revision=j.granted_revision AND active FOR UPDATE)
     THEN RAISE EXCEPTION 'later term exists' USING ERRCODE='P4003'; END IF;
   IF o.kind='purchase' AND EXISTS(SELECT FROM customer_services s JOIN order_items l ON l.id=s.line_id
    WHERE l.order_id=o.id AND s.revision>1) THEN RAISE EXCEPTION 'renewal exists' USING ERRCODE='P4003'; END IF;
   UPDATE fulfillment_jobs SET state='blocked',lease=NULL,lease_until=NULL WHERE order_id=o.id AND state<>'done';
 END IF;
 INSERT INTO refunds(id,order_id,amount,wallet,external_due,prior,actor,reason)
 VALUES(rid,o.id,n,wallet_part,n-wallet_part,o.status,actor_name,why);
 UPDATE orders SET status='refunding',revision=revision+1 WHERE id=o.id;
 PERFORM checkout_event(o.id,'refund_requested',jsonb_build_object('id',rid));
 RETURN rid;
END $$;

CREATE FUNCTION complete_refund(rid uuid,verdict text,provider_ref text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE o orders; r refunds; complete boolean;
BEGIN
 SELECT * INTO STRICT o FROM orders WHERE id=(SELECT order_id FROM refunds WHERE id=rid) FOR UPDATE;
 SELECT * INTO STRICT r FROM refunds WHERE id=rid FOR UPDATE;
 IF r.state IN ('succeeded','failed') THEN RETURN r.state; END IF;
 IF verdict NOT IN ('succeeded','failed') OR verdict IS NULL THEN
    UPDATE refunds SET state=CASE WHEN verdict='pending' THEN 'pending' ELSE 'review' END,
       lease=NULL,lease_until=now()+interval '30 seconds',external_id=coalesce(nullif(provider_ref,''),external_id) WHERE id=rid;
    RETURN 'review';
 END IF;
 IF verdict='failed' THEN
    IF o.kind='topup' THEN PERFORM post_pair(o.customer_id,o.id,rid||':release','release','held','available',r.amount); END IF;
    UPDATE orders SET status=r.prior,revision=revision+1 WHERE id=o.id;
    UPDATE fulfillment_jobs SET state='alert',error_code='refund_failed' WHERE order_id=o.id AND state='blocked';
 ELSE
    IF o.kind='topup' THEN
      PERFORM post_pair(o.customer_id,o.id,rid||':reverse','reversal','held','clearing',r.amount);
    ELSE
      PERFORM post_pair(o.customer_id,o.id,rid||':wallet','refund','sales','available',r.wallet);
      PERFORM post_pair(o.customer_id,o.id,rid||':external','reversal','sales','clearing',r.external_due);
    END IF;
    complete=o.refunded+r.amount=o.total;
    UPDATE orders SET status=CASE WHEN complete THEN 'refunded' ELSE r.prior END,
     refunded=refunded+r.amount,wallet_refunded=wallet_refunded+r.wallet,revision=revision+1 WHERE id=o.id;
    IF complete AND o.kind<>'topup' THEN
      UPDATE fulfillment_jobs SET state='ready',revoke=true,lease=NULL,next_at=now(),created_at=now(),attempts=0
       WHERE order_id=o.id AND state='done';
    END IF;
 END IF;
 UPDATE refunds SET state=verdict,external_id=provider_ref WHERE id=rid;
 PERFORM checkout_event(o.id,'refund_'||verdict,jsonb_build_object('id',rid));
 RETURN verdict;
END $$;
