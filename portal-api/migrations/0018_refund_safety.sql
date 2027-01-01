-- Keep attempts separate from successful polls. Old external requests may
-- have left the process without an acknowledgement. Never redispatch those.
ALTER TABLE refunds
 ADD COLUMN attempts integer NOT NULL DEFAULT 0,
 ADD COLUMN next_at timestamptz NOT NULL DEFAULT now(),
 ADD COLUMN dispatched_at timestamptz,
 ADD COLUMN deadline timestamptz NOT NULL DEFAULT now()+interval '24 hours',
 ADD COLUMN note text NOT NULL DEFAULT '',
 ADD COLUMN observed bigint CHECK(observed>=0),
 ADD COLUMN finished_at timestamptz;
UPDATE refunds SET dispatched_at=least(created_at,now()-interval '24 hours'),deadline=created_at+interval '24 hours',
 note='legacy_unknown' WHERE state IN ('pending','review') AND external_due>0;

DROP INDEX payment_pending;
CREATE INDEX payment_pending ON payment_intents(next_at,lease_until)
 WHERE state IN ('queued','creating','pending','confirming','canceling');
CREATE INDEX service_directory ON customer_services(customer_id,expires_at DESC,id);
CREATE INDEX debit_lookup ON payment_webhook_events(channel_id,lookup) WHERE outcome='bank_debit';
CREATE INDEX refund_pending ON refunds(next_at,lease_until) WHERE state='pending' AND external_due>0;
CREATE INDEX refund_history ON refunds(order_id,created_at,id);
CREATE INDEX return_reference ON refunds(external_id) WHERE state='succeeded';
CREATE INDEX order_directory ON orders(created_at DESC,id);
CREATE INDEX service_orders ON orders(service_id);
CREATE INDEX exception_order ON payment_exceptions(order_id);

-- Match signed bank evidence across key rotations only within the same
-- merchant, currency, account and transfer. Retain all conflicting amounts.
CREATE FUNCTION return_debits(r refunds) RETURNS TABLE(minor bigint,event uuid) LANGUAGE sql STABLE AS $$
 SELECT cents(e.debit->>'minor'),e.id FROM orders o JOIN receipts c ON c.order_id=o.id
 JOIN payment_channels orig ON orig.id=o.channel_id
 JOIN payment_channels ch ON (ch.kind,ch.merchant,ch.environment)=(c.provider,c.merchant,c.environment)
 JOIN payment_webhook_events e ON e.channel_id=ch.id AND e.lookup=coalesce(r.external_id,
   substring(c.evidence->>'return_ref' from '^TRANSFER-([0-9]+)$'))
 WHERE o.id=r.order_id AND c.provider='wise' AND c.environment='live'
   AND e.outcome='bank_debit' AND e.debit->>'merchant'=c.merchant
   AND e.debit->>'balance'=orig.settings->>'balance' AND e.debit->>'currency'='USD'
   AND (e.debit->>'occurred_at')::timestamptz BETWEEN r.created_at-interval '1 minute' AND now()+interval '1 minute'
   AND (c.evidence->>'return_ref'='TRANSFER-'||e.lookup OR c.evidence->>'manual'='true')
$$;
CREATE OR REPLACE FUNCTION bank_debit_seen(rid uuid,token uuid) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
 SELECT coalesce(bool_and(d.minor=r.external_due),false) FROM refunds r
 JOIN orders o ON o.id=r.order_id CROSS JOIN LATERAL return_debits(r) d
 WHERE r.id=rid AND r.lease=token AND r.lease_until>now() AND r.state='pending'
 AND o.external_due=r.external_due
$$;

CREATE OR REPLACE FUNCTION request_refund(o orders,n bigint,actor_name text,why text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE target bigint; wallet_part bigint; rid uuid=gen_random_uuid(); j fulfillment_jobs;
BEGIN
 IF o.status NOT IN ('paid','fulfilled') THEN RAISE EXCEPTION 'state changed' USING ERRCODE='P4003'; END IF;
 IF n<=0 OR n>o.total-o.refunded THEN RAISE EXCEPTION 'refund limit' USING ERRCODE='P4010'; END IF;
 IF o.status='paid' AND n<>o.total THEN RAISE EXCEPTION 'full refund only' USING ERRCODE='P4011'; END IF;
 -- Floor cumulative wallet share; the final leg absorbs all remaining cents.
 target=div((o.refunded+n)::numeric*o.wallet,o.total)::bigint;
 wallet_part=target-o.wallet_refunded;
 IF n>wallet_part AND n-wallet_part<>o.external_due
    AND EXISTS(SELECT FROM payment_channels WHERE id=o.channel_id AND kind IN ('crypto','wise'))
 THEN RAISE EXCEPTION 'external share must be whole' USING ERRCODE='P4012'; END IF;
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

CREATE OR REPLACE FUNCTION complete_refund(rid uuid,verdict text,provider_ref text) RETURNS text LANGUAGE plpgsql AS $$
DECLARE o orders; r refunds; complete boolean;
BEGIN
 SELECT * INTO STRICT o FROM orders WHERE id=(SELECT order_id FROM refunds WHERE id=rid) FOR UPDATE;
 SELECT * INTO STRICT r FROM refunds WHERE id=rid FOR UPDATE;
 IF r.state IN ('succeeded','failed') THEN RETURN r.state; END IF;
 IF o.status<>'refunding' OR verdict IS NULL OR verdict NOT IN ('failed','succeeded')
 THEN RAISE EXCEPTION 'invalid completion' USING ERRCODE='P4003'; END IF;
 IF verdict='succeeded' AND r.external_due>0 THEN
   IF nullif(btrim(provider_ref),'') IS NULL THEN RAISE EXCEPTION 'missing return' USING ERRCODE='22023'; END IF;
   PERFORM pg_advisory_xact_lock(hashtextextended('refund:'||provider_ref,0));
   IF EXISTS(SELECT FROM refunds prev JOIN orders po ON po.id=prev.order_id
      JOIN payment_channels a ON a.id=po.channel_id JOIN payment_channels b ON b.id=o.channel_id
      WHERE prev.state='succeeded' AND prev.external_id=provider_ref
      AND (a.kind,a.environment,a.merchant)=(b.kind,b.environment,b.merchant))
   THEN RAISE EXCEPTION 'return reused' USING ERRCODE='P4014'; END IF;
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
      UPDATE fulfillment_jobs SET state='ready',revoke=true,lease=NULL,lease_until=NULL,next_at=now(),created_at=now(),attempts=0
       WHERE order_id=o.id AND state='done';
    END IF;
 END IF;
 UPDATE refunds SET state=verdict,lease=NULL,lease_until=NULL,finished_at=clock_timestamp(),external_id=coalesce(provider_ref,external_id) WHERE id=rid;
 PERFORM checkout_event(o.id,'refund_'||verdict,jsonb_build_object('id',rid));
 RETURN verdict;
END $$;
