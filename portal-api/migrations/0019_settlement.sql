ALTER TABLE payment_exceptions ADD COLUMN evidence jsonb NOT NULL DEFAULT '{}';
ALTER TABLE payment_exceptions ADD COLUMN resolved_at timestamptz;

CREATE OR REPLACE FUNCTION close_unpaid(o orders,terminal text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF o.paid_at IS NOT NULL OR EXISTS(SELECT FROM receipts WHERE order_id=o.id)
    OR o.status NOT IN ('pending','processing','review') OR terminal NOT IN ('expired','failed','canceled') THEN
  RAISE EXCEPTION 'invalid close' USING ERRCODE='P4003';
 END IF;
 PERFORM post_pair(o.customer_id,o.id,o.id||':release','release','held','available',o.wallet);
 UPDATE payment_intents SET state=terminal,lease=NULL,lease_until=NULL WHERE order_id=o.id;
 UPDATE orders SET status=terminal,revision=revision+1 WHERE id=o.id;
 PERFORM checkout_event(o.id,terminal);
END $$;

CREATE OR REPLACE FUNCTION record_fact(payment uuid,channel uuid,f jsonb,manual boolean DEFAULT false)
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
    SELECT pi.id,pi.channel_id INTO payment,channel FROM payment_intents pi JOIN payment_channels pc ON pc.id=pi.channel_id
     WHERE pi.reference=f->>'reference' AND pc.kind='wise' AND pc.merchant=ch.merchant AND pc.environment=ch.environment
       AND (pi.channel_id=ch.id OR pc.settings->>'balance'=ch.settings->>'balance');
    channel=coalesce(channel,ch.id);
    SELECT * INTO STRICT ch FROM payment_channels WHERE id=channel;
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
   IF amount_due=0 AND f->>'zero_verified'='true' AND o.paid_at IS NULL AND i.external_id=f->>'external_id'
      AND i.reference=f->>'reference' AND (
        (o.status IN ('pending','processing') AND i.state IN ('pending','canceling','confirming'))
        OR (o.status='review' AND i.state='review' AND i.note='reconciling' AND ch.kind<>'wise'))
      AND NOT EXISTS(SELECT FROM payment_exceptions WHERE order_id=o.id AND amount>0 AND resolved_at IS NULL)
      AND NOT EXISTS(SELECT FROM wise_reviews WHERE order_id=o.id AND state='proposed') THEN
       PERFORM close_unpaid(o,decision);
       RETURN decision;
   END IF;
   IF amount_due=0 THEN
      IF o.paid_at IS NULL AND o.status IN ('pending','processing') AND
        EXISTS(SELECT FROM payment_exceptions WHERE order_id=o.id AND amount>0 AND resolved_at IS NULL)
      THEN RETURN payment_review(o.id); END IF;
      RETURN 'superseded';
   END IF;
   -- A non-zero transfer on a failed invoice still requires reconciliation.
 END IF;
 IF decision IS DISTINCT FROM 'paid' THEN issue='review';
 ELSIF o.paid_at IS NOT NULL OR o.status IN ('failed','expired','canceled') THEN issue='closed';
 ELSIF f->>'reference' IS DISTINCT FROM i.reference THEN issue='reference';
 ELSIF amount_due<>o.external_due THEN issue='amount';
 ELSIF NOT manual AND (f->>'at' IS NULL OR (f->>'at')::timestamptz>CASE WHEN ch.kind='crypto' THEN i.quote_until+interval '2 minutes' ELSE o.expires_at END
    OR (f->>'at')::timestamptz < o.created_at-interval '5 minutes') THEN issue='late';
 ELSIF ch.kind<>'wise' AND (i.external_id IS NULL OR i.external_id IS DISTINCT FROM f->>'external_id') THEN issue='intent';
 ELSIF ch.kind='crypto' AND (i.asset IS DISTINCT FROM f->>'asset' OR i.network IS DISTINCT FROM f->>'network'
    OR i.quote->>'atoms' IS DISTINCT FROM f->>'atoms' OR i.quote->>'address' IS DISTINCT FROM f->>'address'
    OR f->>'final' IS DISTINCT FROM 'true') THEN issue='chain';
 ELSIF ch.kind='wise' AND f->>'balance' IS DISTINCT FROM ch.settings->>'balance' THEN issue='recipient';
 END IF;
 IF issue IS NOT NULL THEN
    INSERT INTO payment_exceptions(channel_id,transaction_id,order_id,cause,amount,evidence)
      VALUES(channel,source_id,o.id,issue,amount_due,jsonb_build_object('atoms',f->>'atoms','network',f->>'network','asset',f->>'asset','at',f->>'at','state',decision)) ON CONFLICT DO NOTHING;
    IF NOT FOUND THEN RETURN issue; END IF;
    PERFORM checkout_event(o.id,'payment_exception',jsonb_build_object('cause',issue));
    IF o.paid_at IS NULL AND o.status IN ('pending','processing','review') THEN
      UPDATE orders SET status='review',revision=revision+1 WHERE id=o.id;
      UPDATE payment_intents SET state='review',note=issue,lease=NULL,lease_until=NULL WHERE id=i.id;
    ELSE UPDATE orders SET revision=revision+1 WHERE id=o.id;
    END IF;
    RETURN issue;
 END IF;
 PERFORM mark_paid(o,source_id,jsonb_build_object('manual',manual,'at',f->>'at','return_ref',f->>'return_ref'));
 UPDATE payment_exceptions ex SET resolved_at=clock_timestamp()
 FROM payment_channels original WHERE original.id=ex.channel_id AND ex.transaction_id=source_id
   AND ex.resolved_at IS NULL AND (ex.order_id IS NULL OR ex.order_id=o.id)
   AND (original.kind,original.environment,original.merchant)=(ch.kind,ch.environment,ch.merchant);
 RETURN 'settled';
END $$;

-- A successful lookup resets the consecutive-error counter. A pending
-- result past the grace period needs operator attention, never auto-release.
CREATE FUNCTION payment_review(target uuid) RETURNS text LANGUAGE plpgsql AS $$
BEGIN
 UPDATE payment_intents SET state='review',note='reconciling',lease=NULL,lease_until=NULL WHERE order_id=target;
 UPDATE orders SET status='review',revision=revision+1 WHERE id=target AND paid_at IS NULL;
 PERFORM checkout_event(target,'payment_review');
 RETURN 'review';
END $$;

CREATE FUNCTION retry_delay(n integer) RETURNS interval LANGUAGE sql IMMUTABLE AS $$
 SELECT make_interval(secs=>least(600,5*(1<<least(7,greatest(0,n-1)))))
$$;

-- Persist the boundary before a non-idempotent POST. An expired worker or
-- a second claim can only observe the result, never obtain a second permit.
CREATE FUNCTION finish_return(job text,rid uuid,token uuid,data jsonb) RETURNS text LANGUAGE plpgsql AS $$
DECLARE o orders; r refunds; ch payment_channels; verdict text=data->>'state'; cause_code text;
 observed_minor bigint; highest bigint; ref text=nullif(data->>'external_id','');
BEGIN
 SELECT * INTO o FROM orders WHERE id=(SELECT order_id FROM refunds WHERE id=rid) FOR UPDATE;
 SELECT * INTO r FROM refunds WHERE id=rid AND lease=token AND lease_until>clock_timestamp()
   AND state='pending' FOR UPDATE;
 IF NOT FOUND OR o.status<>'refunding' THEN RETURN 'stale'; END IF;
 SELECT * INTO STRICT ch FROM payment_channels WHERE id=o.channel_id;
 IF job='dispatch' THEN
   IF r.dispatched_at IS NOT NULL OR r.deadline<=now() OR ch.environment<>'live' OR
     (ch.kind IN ('wise','crypto') AND (ref IS NULL OR r.external_due<>o.external_due)) THEN RETURN 'stale'; END IF;
   UPDATE refunds SET dispatched_at=clock_timestamp(),external_id=ref WHERE id=rid;
   PERFORM checkout_event(o.id,'refund_dispatch',jsonb_build_object('id',rid));
   RETURN 'dispatch';
 END IF;
 IF r.external_id IS NOT NULL AND ref IS NOT NULL AND r.external_id<>ref THEN
    cause_code='identity'; ref=r.external_id;
 END IF;
 ref=coalesce(r.external_id,ref);
 IF ch.environment='live' AND ch.kind='wise' THEN
    r.external_id=ref;
    SELECT min(minor),max(minor) INTO observed_minor,highest FROM return_debits(r);
    IF observed_minor IS NOT NULL AND (highest<>observed_minor OR observed_minor<>r.external_due) THEN
        cause_code='debit_difference';
    ELSIF observed_minor IS NOT NULL AND o.external_due=r.external_due AND ref IS NOT NULL THEN verdict='succeeded';
    ELSIF verdict='succeeded' THEN verdict='pending';
    END IF;
 END IF;
 IF cause_code IS NULL AND verdict='succeeded' AND ref IS NOT NULL THEN
    UPDATE refunds SET observed=coalesce(observed_minor,r.external_due),note='' WHERE id=rid;
    RETURN complete_refund(rid,'succeeded',ref);
 END IF;
 IF cause_code IS NULL THEN
    cause_code=CASE WHEN verdict IN ('failed','review') THEN 'rejected'
     WHEN r.deadline<=now() THEN 'return_overdue'
     WHEN data ? 'error' AND r.attempts>=8 THEN 'retry_limit'
     WHEN data ? 'error' THEN 'transient'
     WHEN verdict='pending' THEN 'awaiting_return'
     ELSE 'unknown' END;
 END IF;
 verdict=CASE WHEN cause_code IN ('transient','awaiting_return') THEN 'pending' ELSE 'review' END;
 UPDATE refunds SET lease=NULL,lease_until=NULL,state=verdict,note=cause_code,external_id=ref,
    observed=coalesce(observed_minor,observed),
    attempts=CASE WHEN cause_code='awaiting_return' THEN 0 ELSE attempts END,
    next_at=now()+CASE WHEN cause_code='transient' THEN retry_delay(r.attempts) ELSE interval '30 seconds' END
    WHERE id=rid;
 IF verdict='review' THEN
   UPDATE orders SET revision=revision+1 WHERE id=o.id;
   PERFORM checkout_event(o.id,'refund_review',jsonb_build_object('id',rid,'cause',cause_code,'observed',observed_minor::text));
 END IF;
 RETURN verdict;
END $$;

-- Old counters included every successful poll. Do not confuse them with
-- consecutive errors. Wake once at the invoice deadline, never on every claim.
UPDATE payment_intents SET attempts=0,next_at=least(next_at,quote_until)
 WHERE state IN ('pending','confirming','canceling') AND note<>'reconciling';
CREATE FUNCTION wake_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.quote_until IS DISTINCT FROM OLD.quote_until AND NEW.note<>'reconciling' THEN
    NEW.next_at=least(NEW.next_at,NEW.quote_until);
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER invoice_deadline BEFORE UPDATE OF quote_until ON payment_intents FOR EACH ROW EXECUTE FUNCTION wake_invoice();

CREATE OR REPLACE FUNCTION claim_payment(mode text) RETURNS jsonb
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
    WHERE a.state='pending' AND a.external_due>0 AND a.next_at<=now() AND pc.environment=mode AND coalesce(a.lease_until,'-infinity')<=now()
    ORDER BY a.next_at LIMIT 1 FOR UPDATE OF b,a SKIP LOCKED;
    IF FOUND THEN
       job='refund';
       UPDATE refunds SET lease=token,lease_until=until_at,attempts=attempts+1 WHERE id=r.id;
       IF r.attempts>=8 OR r.deadline<=now() THEN
         PERFORM finish_return(job,r.id,token,'{"error":true}'); RETURN NULL;
       END IF;
       SELECT * INTO STRICT i FROM payment_intents WHERE order_id=r.order_id;
    ELSE
       IF mode='sandbox' THEN
         SELECT pi.* INTO i FROM orders b JOIN payment_intents pi ON b.id=pi.order_id
         JOIN payment_channels pc ON pc.id=pi.channel_id JOIN test_receipts t ON t.intent_id=pi.id
         WHERE pc.environment=mode AND t.payload ? 'request' AND pi.external_id IS NOT NULL
           AND coalesce(pi.lease_until,'-infinity')<=now() LIMIT 1 FOR UPDATE OF b,pi SKIP LOCKED;
         IF FOUND THEN job='simulate'; END IF;
       END IF;
       IF job IS NULL THEN
         SELECT pi.* INTO i FROM orders b JOIN payment_intents pi ON b.id=pi.order_id
         JOIN payment_channels pc ON pc.id=pi.channel_id
         WHERE pc.environment=mode AND coalesce(pi.lease_until,'-infinity')<=now()
           AND pi.state IN ('queued','creating','pending','confirming','canceling') AND pi.next_at<=now()
         ORDER BY pi.next_at LIMIT 1 FOR UPDATE OF b,pi SKIP LOCKED;
         IF NOT FOUND THEN RETURN NULL; END IF;
         IF i.state IN ('queued','creating') AND i.quote_until<=now() THEN
           SELECT * INTO STRICT o FROM orders WHERE id=i.order_id;
           IF i.state='queued' AND i.attempts=0 AND i.external_id IS NULL THEN
             PERFORM close_unpaid(o,'expired');
           ELSE PERFORM payment_review(o.id);
           END IF;
           RETURN NULL;
         END IF;
         IF i.attempts>=8 THEN PERFORM payment_review(i.order_id); RETURN NULL; END IF;
         job=CASE WHEN i.state IN ('queued','creating') THEN 'create'
           WHEN i.state='canceling' THEN 'cancel' WHEN i.quote_until<=now() THEN 'expire' ELSE 'poll' END;
       END IF;
       UPDATE payment_intents SET lease=token,lease_until=until_at,attempts=attempts+1,
          state=CASE WHEN job='create' THEN 'creating' ELSE state END WHERE id=i.id;
    END IF;
 END IF;
 SELECT * INTO STRICT ch FROM payment_channels WHERE id=coalesce(e.channel_id,i.channel_id);
 SELECT * INTO o FROM orders WHERE id=i.order_id;
 IF mode='sandbox' THEN SELECT * INTO test FROM test_receipts WHERE intent_id=i.id; END IF;
 RETURN jsonb_build_object('job',job,'lease',token,'channel',to_jsonb(ch)-'hook_secret','event',e.id,'lookup',e.lookup,
     'order',o.id,'intent',i.id,'reference',i.reference,'external_id',i.external_id,'asset',i.asset,
     'network',i.network,'amount',o.external_due::text,'quote',i.quote,'until',i.quote_until,'note',i.note,
     'test',test.payload,'command',test.command,'refund',r.id,'refund_minor',r.external_due::text,
     'refund_external',r.external_id,'dispatched',r.dispatched_at IS NOT NULL,
     'replay_safe',r.dispatched_at>now()-interval '23 hours' AND r.created_at>now()-interval '23 hours','receipt',(SELECT evidence FROM receipts WHERE order_id=o.id),
     'transaction',(SELECT transaction_id FROM receipts WHERE order_id=o.id));
END $$;

CREATE OR REPLACE FUNCTION finish_payment(job text,resource uuid,token uuid,data jsonb) RETURNS text
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE i payment_intents; e payment_webhook_events; o orders; ch payment_channels; outcome_value text; deadline_at timestamptz; due_at timestamptz;
BEGIN
 IF job='event' THEN
   SELECT * INTO e FROM payment_webhook_events WHERE id=resource AND lease=token AND lease_until>clock_timestamp() AND outcome='pending' FOR UPDATE;
   IF NOT FOUND THEN RETURN 'stale'; END IF;
   SELECT * INTO i FROM payment_intents WHERE channel_id=e.channel_id AND external_id=e.lookup;
   IF data ? 'error' THEN
     UPDATE payment_webhook_events SET lease=NULL,lease_until=now()+retry_delay(attempts),
       outcome=CASE WHEN attempts>=8 THEN 'review' ELSE 'pending' END WHERE id=e.id;
     RETURN 'retry';
   END IF;
   outcome_value=record_fact(i.id,e.channel_id,data);
   UPDATE payment_webhook_events SET outcome=outcome_value,lease=NULL WHERE id=e.id;
   RETURN outcome_value;
 ELSIF job IN ('refund','dispatch') THEN
   RETURN finish_return(job,resource,token,data);
 END IF;
 SELECT * INTO STRICT o FROM orders WHERE id=(SELECT order_id FROM payment_intents WHERE id=resource) FOR UPDATE;
 SELECT * INTO i FROM payment_intents WHERE id=resource AND lease=token AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN 'stale'; END IF;
 SELECT * INTO STRICT ch FROM payment_channels WHERE id=i.channel_id;
 IF data ? 'error' THEN
   IF i.attempts>=8 AND i.state IN ('creating','pending','confirming','canceling') THEN
      RETURN payment_review(o.id);
   END IF;
   UPDATE payment_intents SET lease=NULL,lease_until=NULL,note='reconciling',next_at=now()+retry_delay(attempts) WHERE id=i.id;
   RETURN 'retry';
 END IF;
 deadline_at=i.quote_until;
 IF job='create' AND ch.kind='crypto' AND ch.environment='live' THEN
    deadline_at=to_timestamp((data->>'expired_at')::bigint);
    IF deadline_at IS NULL OR deadline_at>now()+interval '17 minutes' OR deadline_at<o.created_at THEN
       RETURN payment_review(o.id);
    END IF;
 END IF;
 due_at=now()+make_interval(secs=>coalesce((ch.settings->>'poll_seconds')::integer,30));
 IF deadline_at>now() THEN due_at=least(due_at,deadline_at); END IF;
 UPDATE payment_intents SET lease=NULL,lease_until=NULL,next_at=due_at,attempts=0 WHERE id=i.id;
 IF job='create' THEN
    IF i.state<>'creating' OR coalesce(length(data->>'external_id'),0)<1 THEN RETURN payment_review(o.id); END IF;
    UPDATE payment_intents SET state='pending',external_id=data->>'external_id',quote=data->'quote',
       quote_until=deadline_at,note='' WHERE id=i.id;
    RETURN 'created';
 ELSIF job='simulate' AND ch.environment='sandbox' THEN
    UPDATE test_receipts SET payload=data->'response' WHERE intent_id=i.id AND command=(data->>'command')::uuid;
    IF NOT FOUND THEN RETURN 'stale'; END IF;
    IF data->>'scenario'='tamper' THEN UPDATE payment_intents SET note='invalid_signature' WHERE id=i.id; END IF;
    RETURN 'simulated';
 ELSIF job IN ('poll','cancel','expire') THEN
    IF data->>'state' IN ('pending','confirming') AND deadline_at<=now() THEN
       IF ch.kind='crypto' AND deadline_at+interval '2 minutes'>now() THEN
          UPDATE payment_intents SET next_at=least(due_at,now()+interval '15 seconds') WHERE id=i.id;
       ELSE RETURN payment_review(o.id);
       END IF;
    END IF;
    RETURN record_fact(i.id,i.channel_id,data);
 END IF;
 RAISE EXCEPTION 'invalid result' USING ERRCODE='22023';
END $$;
