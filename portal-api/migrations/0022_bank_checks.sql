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
    PERFORM pg_advisory_xact_lock(hashtextextended(ch.kind||ch.environment||ch.merchant||source_id,0));
    INSERT INTO payment_exceptions(channel_id,transaction_id,cause,amount)
      VALUES(channel,source_id,CASE WHEN ch.kind='wise' AND f->>'balance' IS DISTINCT FROM ch.settings->>'balance'
        THEN 'recipient' ELSE 'unmatched' END,amount_due) ON CONFLICT DO NOTHING;
    RETURN 'unmatched';
 END IF;
 SELECT * INTO STRICT i FROM payment_intents WHERE id=payment FOR UPDATE;
 -- Distinct notifications and manual reconciliation serialize on the economic fact.
 PERFORM pg_advisory_xact_lock(hashtextextended(ch.kind||ch.environment||ch.merchant||source_id,0));
 IF EXISTS(SELECT FROM receipts WHERE provider=ch.kind AND environment=ch.environment
    AND merchant=ch.merchant AND transaction_id=source_id) THEN
    -- A late contradiction to a manual receipt is evidence, not a duplicate.
    IF ch.kind='wise' AND NOT manual AND decision='paid' AND NOT EXISTS(
      SELECT FROM receipts WHERE order_id=o.id AND transaction_id=source_id AND amount=amount_due
      AND f->>'balance'=ch.settings->>'balance' AND f->>'reference'=i.reference) THEN
      INSERT INTO payment_exceptions(channel_id,transaction_id,order_id,cause,amount)
       VALUES(channel,source_id,o.id,'contradiction',amount_due) ON CONFLICT DO NOTHING;
      IF FOUND THEN
        UPDATE orders SET revision=revision+1 WHERE id=o.id;
        PERFORM checkout_event(o.id,'payment_exception','{"cause":"contradiction"}');
      END IF;
      RETURN 'contradiction';
    END IF;
    RETURN 'duplicate';
 END IF;
 IF manual AND ch.kind='wise' AND EXISTS(
   SELECT FROM payment_exceptions ex JOIN payment_channels pc ON pc.id=ex.channel_id
   WHERE (pc.kind,pc.environment,pc.merchant)=(ch.kind,ch.environment,ch.merchant) AND ex.transaction_id=source_id
    AND (ex.amount<>o.external_due OR ex.cause NOT IN ('unmatched','review','late')
     OR (ex.order_id IS NOT NULL AND ex.order_id<>o.id) OR pc.settings->>'balance' IS DISTINCT FROM ch.settings->>'balance'))
 THEN RAISE EXCEPTION 'conflicting transfer' USING ERRCODE='P4014'; END IF;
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
   AND ex.resolved_at IS NULL AND ex.amount=o.external_due AND ex.cause IN ('unmatched','review','late')
   AND original.settings->>'balance' IS NOT DISTINCT FROM ch.settings->>'balance' AND (ex.order_id IS NULL OR ex.order_id=o.id)
   AND (original.kind,original.environment,original.merchant)=(ch.kind,ch.environment,ch.merchant);
 RETURN 'settled';
END $$;

CREATE OR REPLACE FUNCTION claim_payment(mode text) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE i payment_intents; o orders; ch payment_channels; e payment_webhook_events; r refunds;
 job text; token uuid=gen_random_uuid(); until_at timestamptz=now()+interval '45 seconds'; test test_receipts;
BEGIN
 WITH spent AS (
   SELECT a.id FROM payment_webhook_events a JOIN payment_channels pc ON pc.id=a.channel_id
   WHERE a.outcome='pending' AND a.attempts>=8 AND pc.environment=mode
   AND coalesce(a.lease_until,'-infinity')<=now() LIMIT 32 FOR UPDATE OF a SKIP LOCKED)
 UPDATE payment_webhook_events SET outcome='review',lease=NULL,lease_until=NULL WHERE id IN (SELECT id FROM spent);
 SELECT a.* INTO e FROM payment_webhook_events a JOIN payment_channels pc ON pc.id=a.channel_id
 WHERE a.outcome='pending' AND a.attempts<8 AND pc.environment=mode AND coalesce(a.lease_until,'-infinity')<=now()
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

CREATE FUNCTION verify_return(r refunds,ref text,actual bigint) RETURNS void LANGUAGE plpgsql AS $$
DECLARE c receipts; anchor text;
BEGIN
 SELECT * INTO STRICT c FROM receipts WHERE order_id=r.order_id;
 IF c.provider='wise' THEN
   anchor=substring(c.evidence->>'return_ref' FROM '^TRANSFER-([0-9]+)$');
   IF anchor IS NOT NULL AND ref IS DISTINCT FROM anchor OR
      (c.environment='live' AND (ref !~ '^[0-9]{1,20}$' OR
       (anchor IS NULL AND r.external_id IS NULL AND c.evidence->>'manual' IS DISTINCT FROM 'true')))
     THEN RAISE EXCEPTION 'inconsistent reference' USING ERRCODE='22023'; END IF;
   r.external_id=ref;
   IF NOT EXISTS(SELECT FROM return_debits(r) WHERE minor=actual)
     AND actual>r.external_due+least(10000,greatest(100,r.external_due/5)) THEN
       RAISE EXCEPTION 'unverified difference requires bank evidence' USING ERRCODE='P4003';
   END IF;
 ELSIF actual IS DISTINCT FROM r.external_due THEN RAISE EXCEPTION 'invalid difference' USING ERRCODE='22023';
 END IF;
END $$;

CREATE OR REPLACE FUNCTION resolve_order(o orders,op text,arg jsonb,who text) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE proposal resolutions; r refunds; intent payment_intents; verified bigint; delta bigint;
  proof text=btrim(arg->>'evidence'); why text=btrim(arg->>'reason'); choice text=arg->>'action';
  ref text=nullif(btrim(arg->>'external_id'),''); actual bigint;
BEGIN
 IF coalesce(length(proof),0) NOT BETWEEN 1 AND 200 OR coalesce(length(why),0) NOT BETWEEN 1 AND 150
    OR coalesce(length(btrim(who)),0)=0 THEN RAISE EXCEPTION 'evidence required' USING ERRCODE='22023'; END IF;
 SELECT * INTO r FROM refunds WHERE order_id=o.id AND state='review' FOR UPDATE;
 SELECT * INTO intent FROM payment_intents WHERE order_id=o.id FOR UPDATE;
 IF op='orders.propose' THEN
   IF EXISTS(SELECT FROM resolutions WHERE order_id=o.id AND state='proposed')
      OR EXISTS(SELECT FROM wise_reviews WHERE order_id=o.id AND state='proposed') THEN
       RAISE EXCEPTION 'review active' USING ERRCODE='P4003';
   END IF;
   IF choice IN ('refund_retry','refund_void','refund_post') THEN
     IF o.status<>'refunding' OR r.id IS NULL OR r.id IS DISTINCT FROM (arg->>'refund_id')::uuid
       OR r.lease_until>clock_timestamp() THEN RAISE EXCEPTION 'not in review' USING ERRCODE='P4003'; END IF;
     IF choice='refund_post' THEN
       actual=cents(arg->>'observed');
       PERFORM verify_return(r,ref,actual);
       IF ref IS NULL OR ref!~'^[a-zA-Z0-9_.-]{1,180}$' OR actual=0
         OR (r.external_id IS NOT NULL AND ref<>r.external_id)
         OR (r.observed IS NOT NULL AND actual<>r.observed)
         OR (actual<>r.external_due AND NOT EXISTS(SELECT FROM payment_channels WHERE id=o.channel_id AND kind='wise'))
       THEN RAISE EXCEPTION 'invalid return evidence' USING ERRCODE='22023'; END IF;
     END IF;
     IF choice='refund_void' AND (r.observed>0 OR EXISTS(SELECT FROM return_debits(r)))
       THEN RAISE EXCEPTION 'debit recorded' USING ERRCODE='P4003'; END IF;
   ELSIF choice IN ('close_unpaid','close_returned') THEN
     IF o.status<>'review' OR o.paid_at IS NOT NULL OR intent.state IS DISTINCT FROM 'review'
       OR intent.lease_until>clock_timestamp() THEN RAISE EXCEPTION 'not in review' USING ERRCODE='P4003'; END IF;
     IF choice='close_unpaid' AND EXISTS(SELECT FROM payment_exceptions
         WHERE order_id=o.id AND resolved_at IS NULL AND amount>0)
       THEN RAISE EXCEPTION 'funds recorded' USING ERRCODE='P4003'; END IF;
   ELSIF choice='exception_returned' THEN
     IF o.status IN ('pending','processing','review','refunding') OR NOT EXISTS(
       SELECT FROM payment_exceptions WHERE order_id=o.id AND resolved_at IS NULL)
       THEN RAISE EXCEPTION 'no exception' USING ERRCODE='P4003'; END IF;
   ELSE RAISE EXCEPTION 'unknown disposition' USING ERRCODE='22023'; END IF;
   IF choice IN ('close_returned','exception_returned') AND (ref IS NULL OR ref!~'^[a-zA-Z0-9_.-]{1,180}$')
      THEN RAISE EXCEPTION 'return proof required' USING ERRCODE='22023'; END IF;
   IF choice NOT IN ('refund_post','close_returned','exception_returned') THEN ref=NULL; END IF;
   INSERT INTO resolutions(order_id,refund_id,revision,action,proposer,evidence,reason,external_id,observed)
   VALUES(o.id,r.id,o.revision+1,choice,who,proof,why,ref,actual) RETURNING * INTO proposal;
   UPDATE orders SET revision=revision+1 WHERE id=o.id;
 ELSE
   SELECT * INTO proposal FROM resolutions WHERE order_id=o.id AND id=(arg->>'review_id')::uuid
      AND revision=o.revision AND state='proposed' FOR UPDATE;
   IF NOT FOUND THEN RAISE EXCEPTION 'proposal changed' USING ERRCODE='P4003'; END IF;
   IF proposal.proposer=who THEN RAISE EXCEPTION 'self approval' USING ERRCODE='42501'; END IF;
   UPDATE resolutions SET reviewer=who,decided_at=clock_timestamp(),verification=proof,decision=why,
     state=CASE WHEN op='orders.approve' THEN 'approved' ELSE 'rejected' END WHERE id=proposal.id;
   choice=proposal.action;
   IF op='orders.reject' THEN
     UPDATE orders SET revision=revision+1 WHERE id=o.id;
   ELSIF proposal.refund_id IS NOT NULL THEN
     IF o.status<>'refunding' OR proposal.refund_id IS DISTINCT FROM r.id OR r.lease_until>clock_timestamp()
       THEN RAISE EXCEPTION 'refund changed' USING ERRCODE='P4003'; END IF;
     IF choice='refund_retry' THEN
       -- Retain dispatched_at and provider identity. This authorizes another
       -- verification window, never a second non-idempotent external write.
       UPDATE refunds SET state='pending',attempts=0,next_at=now(),deadline=now()+interval '24 hours',
          lease=NULL,lease_until=NULL,note='retry' WHERE id=r.id;
       UPDATE orders SET revision=revision+1 WHERE id=o.id;
     ELSIF choice='refund_void' THEN
       IF r.observed>0 OR EXISTS(SELECT FROM return_debits(r)) THEN RAISE EXCEPTION 'debit recorded' USING ERRCODE='P4003'; END IF;
       PERFORM complete_refund(r.id,'failed',r.external_id);
     ELSE
       PERFORM verify_return(r,proposal.external_id,proposal.observed);
       r.external_id=proposal.external_id;
       verified=proposal.observed;
       IF EXISTS(SELECT FROM return_debits(r) WHERE minor<>verified)
          THEN RAISE EXCEPTION 'changed debit' USING ERRCODE='P4003'; END IF;
       delta=verified-r.external_due;
       UPDATE refunds SET observed=verified,note=CASE WHEN delta=0 THEN 'verified' ELSE 'difference_written_off' END WHERE id=r.id;
       PERFORM complete_refund(r.id,'succeeded',r.external_id);
       -- Keep the observed cash leg reconcilable even with a bank fee or
       -- an explicitly accepted short return. Do not change customer share.
       IF delta<>0 THEN
         PERFORM post_pair(o.customer_id,o.id,r.id||':difference','adjust',
           CASE WHEN delta>0 THEN 'adjustments' ELSE 'clearing' END,
           CASE WHEN delta>0 THEN 'clearing' ELSE 'adjustments' END,abs(delta));
       END IF;
     END IF;
   ELSE
     IF choice='exception_returned' THEN
        UPDATE orders SET revision=revision+1 WHERE id=o.id;
     ELSE
        IF o.status<>'review' OR o.paid_at IS NOT NULL OR intent.state IS DISTINCT FROM 'review'
         OR EXISTS(SELECT FROM wise_reviews WHERE order_id=o.id AND state='proposed')
         THEN RAISE EXCEPTION 'payment changed' USING ERRCODE='P4003'; END IF;
        PERFORM close_unpaid(o,'canceled');
     END IF;
     UPDATE payment_exceptions SET resolved_at=clock_timestamp() WHERE order_id=o.id AND resolved_at IS NULL;
   END IF;
 END IF;
 PERFORM checkout_event(o.id,op,jsonb_build_object('case',proposal.id,'action',choice,'actor',who));
 RETURN proposal.id;
END $$;
