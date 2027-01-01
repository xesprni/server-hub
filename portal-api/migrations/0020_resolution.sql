-- Every proposal is bound to the revision after admission. Automatic
-- settlement or new evidence invalidates approval of the old snapshot.
CREATE TABLE resolutions (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), order_id uuid NOT NULL REFERENCES orders,
 refund_id uuid REFERENCES refunds, revision bigint NOT NULL,
 action text NOT NULL CHECK(action IN ('refund_retry','refund_void','refund_post','close_unpaid','close_returned','exception_returned')),
 proposer text NOT NULL, evidence text NOT NULL, reason text NOT NULL,
 external_id text, observed bigint CHECK(observed>0), created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'proposed' CHECK(state IN ('proposed','rejected','approved','superseded')),
 reviewer text, verification text, decision text, decided_at timestamptz,
 CHECK(proposer IS DISTINCT FROM reviewer),
 CHECK((state IN ('approved','rejected'))=(reviewer IS NOT NULL)),
 CHECK((action IN ('refund_retry','refund_void','refund_post'))=(refund_id IS NOT NULL))
);
CREATE UNIQUE INDEX one_resolution ON resolutions(order_id) WHERE state='proposed';
CREATE INDEX case_history ON resolutions(order_id,created_at);

CREATE FUNCTION supersede_case() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 UPDATE resolutions SET state='superseded',decided_at=clock_timestamp()
   WHERE order_id=NEW.id AND revision<>NEW.revision AND state='proposed';
 RETURN NEW;
END $$;
CREATE TRIGGER stale_cases AFTER UPDATE OF revision ON orders FOR EACH ROW EXECUTE FUNCTION supersede_case();

CREATE FUNCTION resolve_order(o orders,op text,arg jsonb,who text) RETURNS uuid LANGUAGE plpgsql AS $$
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

CREATE OR REPLACE FUNCTION receipt_view(o orders,internal boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT jsonb_build_object('id',o.id,'kind',o.kind,'status',o.status,'created_at',o.created_at,'paid_at',o.paid_at,
 'currency',o.currency,'expires_at',coalesce(i.quote_until,o.expires_at),'wallet',o.wallet::text,'external',o.external_due::text,
 'total',o.total::text,'refunded',o.refunded::text,'wallet_refunded',o.wallet_refunded::text,'revision',o.revision,
 'locale',o.locale,'terms',o.terms,'brand',o.brand-ARRAY['mail','prefix'],'channel',ch.kind,
 'sandbox',ch.environment='sandbox','service_id',o.service_id,'reference',i.reference,
 'payment',i.state,'note',i.note,'asset',i.asset,'network',i.network,'quote_until',i.quote_until,
 'quote',CASE WHEN internal THEN '{}'::jsonb ELSE i.quote END,'job',j.state,'job_error',j.error_code,
 'refunds',coalesce((SELECT jsonb_agg(jsonb_build_object('id',f.id,'amount',f.amount::text,
 'wallet',f.wallet::text,'external',f.external_due::text,'state',f.state,'created_at',f.created_at,
 'finished_at',f.finished_at,'difference',(f.observed-f.external_due)::text)
 || CASE WHEN internal THEN jsonb_build_object('actor',f.actor,'reason',f.reason,'external_id',f.external_id,
   'attempts',f.attempts,'next_at',f.next_at,'deadline',f.deadline,'note',f.note,'dispatched_at',f.dispatched_at,
   'observed',f.observed::text,'debits',coalesce((SELECT jsonb_agg(jsonb_build_object('event',d.event,'minor',d.minor::text))
   FROM return_debits(f) d),'[]')) ELSE '{}' END ORDER BY f.created_at,f.id) FROM refunds f WHERE f.order_id=o.id),'[]'),
 'items',coalesce((SELECT jsonb_agg(jsonb_build_object('offer',public_offer(l.snapshot),
 'wallet',l.wallet::text,'external',l.external_due::text,'quantity',l.quantity,'price',l.price::text) ORDER BY l.id)
 FROM order_items l WHERE l.order_id=o.id),'[]'::jsonb))
 || CASE WHEN internal THEN jsonb_build_object('customer_id',o.customer_id,'attempts',j.attempts,
 'merchant',ch.merchant,'recipient',ch.settings->>'balance','transaction_id',r.transaction_id,
 'resolutions',coalesce((SELECT jsonb_agg(to_jsonb(x)||jsonb_build_object('observed',x.observed::text)
   ORDER BY x.created_at) FROM resolutions x WHERE x.order_id=o.id),'[]'),
 'exceptions',coalesce((SELECT jsonb_agg(to_jsonb(e)||jsonb_build_object('amount',e.amount::text,'id',e.id::text)
   ORDER BY e.id) FROM payment_exceptions e WHERE e.order_id=o.id),'[]'),
 'reviews',coalesce((SELECT jsonb_agg(to_jsonb(w)-'amount'||jsonb_build_object('minor',w.amount::text)) FROM wise_reviews w WHERE w.order_id=o.id),'[]'))
 ELSE '{}' END
 FROM payment_channels ch LEFT JOIN payment_intents i ON i.order_id=o.id
 LEFT JOIN fulfillment_jobs j ON j.order_id=o.id LEFT JOIN receipts r ON r.order_id=o.id WHERE ch.id=o.channel_id
$$;

CREATE FUNCTION operator_receipt(o orders,global_access boolean) RETURNS jsonb LANGUAGE sql STABLE AS $$
 SELECT CASE WHEN global_access THEN receipt_view(o,true)
 ELSE (receipt_view(o,false)-'quote')||jsonb_build_object('customer_id',o.customer_id,'attempts',j.attempts,
   'reviews','[]'::jsonb,'resolutions','[]'::jsonb,'exceptions','[]'::jsonb,'quote','{}'::jsonb) END
 FROM (SELECT 1) q LEFT JOIN fulfillment_jobs j ON j.order_id=o.id
$$;

CREATE OR REPLACE FUNCTION shop_admin(op text,arg jsonb,actor_name text,allowed_groups text[],unrestricted boolean)
 RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE o orders; i payment_intents; ch payment_channels; item jsonb; n bigint; rid uuid; decision text;
 result jsonb; review wise_reviews; c uuid; key text; v bigint; sign_op text; row_id uuid;
BEGIN
 IF unrestricted IS NULL OR allowed_groups IS NULL OR nullif(btrim(actor_name),'') IS NULL
 THEN RAISE EXCEPTION 'invalid actor' USING ERRCODE='42501'; END IF;
 IF op IN ('orders.propose','orders.approve','orders.reject','wise.propose','wise.approve','wise.reject') THEN
    IF NOT unrestricted OR NOT public.commerce_authorized(actor_name,op)
       THEN RAISE EXCEPTION 'review permission required' USING ERRCODE='42501'; END IF;
 END IF;
 IF op='wallet.version' THEN
    IF NOT unrestricted THEN RAISE EXCEPTION 'global role required' USING ERRCODE='42501'; END IF;
    RETURN to_jsonb(coalesce((SELECT version FROM wallet_accounts WHERE customer_id=(arg->>'resource')::uuid),0));
 END IF;
 IF op IN ('channels.read','channels.write') THEN
   IF NOT unrestricted THEN RAISE EXCEPTION 'global role required' USING ERRCODE='42501'; END IF;
   IF op='channels.read' THEN
     RETURN (SELECT jsonb_agg(jsonb_build_object('id',id,'kind',kind,'merchant',merchant,'enabled',enabled,
       'environment',environment,'version',version,'settings',settings,'configured',credential<>'') ORDER BY kind)
       FROM payment_channels WHERE current_version);
   END IF;
   key=arg->>'kind';
   PERFORM pg_advisory_xact_lock(hashtextextended('channel:'||key,0));
   SELECT * INTO ch FROM payment_channels WHERE kind=key AND current_version FOR UPDATE;
   v=coalesce(ch.version,0);
   IF v IS DISTINCT FROM (arg->>'expected')::bigint THEN RAISE EXCEPTION 'version' USING ERRCODE='P4003'; END IF;
   IF num_nonnulls(arg->>'cipher',arg->>'verifier',arg->>'key_id') NOT IN (0,3)
     THEN RAISE EXCEPTION 'credential pair' USING ERRCODE='22023'; END IF;
   IF arg->>'cipher' IS NULL AND key<>'balance' AND (ch.id IS NULL OR ch.merchant IS DISTINCT FROM arg->>'merchant'
      OR ch.environment IS DISTINCT FROM arg->>'environment') THEN RAISE EXCEPTION 'rekey' USING ERRCODE='22023'; END IF;
   UPDATE payment_channels SET current_version=false WHERE id=ch.id;
   INSERT INTO payment_channels(kind,merchant,environment,enabled,version,settings,credential,hook_secret,key_id)
   VALUES(key,arg->>'merchant',arg->>'environment',(arg->>'enabled')::boolean,v+1,arg->'settings',
     coalesce(arg->>'cipher',ch.credential),coalesce(arg->>'verifier',ch.hook_secret),coalesce(arg->>'key_id',ch.key_id))
   RETURNING id INTO row_id;
   RETURN jsonb_build_object('id',row_id,'version',v+1);
 ELSIF op='wallet.adjust' THEN
   IF NOT unrestricted THEN RAISE EXCEPTION 'global role required' USING ERRCODE='42501'; END IF;
   c=(arg->>'resource')::uuid;
   PERFORM 1 FROM customers WHERE id=c AND verified FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
   IF (wallet_lock(c)).version IS DISTINCT FROM (arg->>'expected')::bigint THEN RAISE EXCEPTION 'stale wallet' USING ERRCODE='P4003'; END IF;
   n=cents(arg->>'minor'); sign_op=arg->>'direction';
   IF n=0 OR sign_op NOT IN ('credit','debit') OR n>(SELECT max_order FROM commerce_policy) THEN RAISE EXCEPTION 'invalid adjustment' USING ERRCODE='22023'; END IF;
   PERFORM post_pair(c,NULL,'adjust:'||actor_name||':'||(arg->>'key_hash'),'adjust',
     CASE WHEN sign_op='credit' THEN 'adjustments' ELSE 'available' END,
     CASE WHEN sign_op='credit' THEN 'available' ELSE 'adjustments' END,n);
   RETURN jsonb_build_object('id',c);
 ELSIF op IN ('orders.read','wise.read') THEN
   SELECT jsonb_agg(data) INTO result FROM (
    SELECT operator_receipt(p,unrestricted) AS data FROM orders p JOIN payment_channels pc ON pc.id=p.channel_id
    WHERE (op<>'wise.read' OR pc.kind='wise') AND (nullif(arg->>'status','') IS NULL OR p.status=arg->>'status')
      AND (nullif(arg->>'kind','') IS NULL OR p.kind=arg->>'kind')
      AND (unrestricted OR (p.kind<>'topup' AND NOT EXISTS(SELECT FROM order_items l WHERE l.order_id=p.id AND (l.snapshot->>'group_code'=ANY(allowed_groups)) IS NOT TRUE)))
    ORDER BY p.created_at DESC,p.id LIMIT 50 OFFSET cents(coalesce(arg->>'offset','0'))
   ) q;
   RETURN coalesce(result,'[]');
 END IF;
 IF op='orders.detail' THEN
    SELECT * INTO o FROM orders WHERE id=(arg->>'resource')::uuid;
 ELSE
    SELECT * INTO o FROM orders WHERE id=(arg->>'resource')::uuid FOR UPDATE;
 END IF;
 IF NOT FOUND OR NOT (unrestricted OR (o.kind<>'topup' AND NOT EXISTS(
    SELECT FROM order_items l WHERE l.order_id=o.id AND (l.snapshot->>'group_code'=ANY(allowed_groups)) IS NOT TRUE)))
    THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
 IF op='orders.detail' THEN RETURN operator_receipt(o,unrestricted); END IF;
 IF o.revision IS DISTINCT FROM (arg->>'expected')::bigint THEN RAISE EXCEPTION 'state changed' USING ERRCODE='P4003'; END IF;
 IF op IN ('orders.propose','orders.approve','orders.reject') THEN
   rid=resolve_order(o,op,arg,actor_name);
 ELSIF op='orders.retry' THEN
   UPDATE fulfillment_jobs SET state='ready',created_at=now(),next_at=now(),lease=NULL,lease_until=NULL,error_code=''
   WHERE order_id=o.id AND state IN ('retry','alert') AND ((NOT revoke AND o.status='paid') OR (revoke AND o.status='refunded'));
   IF NOT FOUND THEN RAISE EXCEPTION 'not retryable' USING ERRCODE='P4003'; END IF;
   UPDATE orders SET revision=revision+1 WHERE id=o.id;
   PERFORM checkout_event(o.id,'retry');
 ELSIF op='orders.refund' THEN
   rid=request_refund(o,cents(arg->>'minor'),actor_name,arg->>'reason');
   IF EXISTS(SELECT FROM refunds WHERE id=rid AND external_due=0) THEN PERFORM complete_refund(rid,'succeeded','internal'); END IF;
 ELSIF op IN ('wise.propose','wise.approve','wise.reject') THEN
   SELECT * INTO STRICT ch FROM payment_channels WHERE id=o.channel_id;
   IF ch.kind<>'wise' OR o.status NOT IN ('pending','processing','review') THEN RAISE EXCEPTION 'closed' USING ERRCODE='P4003'; END IF;
   SELECT * INTO STRICT i FROM payment_intents WHERE order_id=o.id FOR UPDATE;
   IF op='wise.propose' THEN
     IF EXISTS(SELECT FROM resolutions WHERE order_id=o.id AND state='proposed') THEN
       RAISE EXCEPTION 'review active' USING ERRCODE='P4003'; END IF;
     IF cents(arg->>'minor')<>o.external_due OR arg->>'reference' IS DISTINCT FROM i.reference
        OR arg->>'recipient' IS DISTINCT FROM ch.settings->>'balance' OR arg->>'currency' IS DISTINCT FROM 'USD'
        OR length(arg->>'evidence') NOT BETWEEN 1 AND 200 THEN RAISE EXCEPTION 'proof' USING ERRCODE='22023'; END IF;
     INSERT INTO wise_reviews(order_id,transaction_id,amount,evidence,proposer)
       VALUES(o.id,arg->>'transaction_id',o.external_due,arg->>'evidence',actor_name) RETURNING id INTO rid;
     UPDATE orders SET status='review',revision=revision+1 WHERE id=o.id;
     UPDATE payment_intents SET state='review',note='manual',lease=NULL,lease_until=NULL WHERE id=i.id;
   ELSE
     SELECT * INTO STRICT review FROM wise_reviews WHERE id=(arg->>'review_id')::uuid AND order_id=o.id AND state='proposed' FOR UPDATE;
     IF review.proposer=actor_name THEN RAISE EXCEPTION 'self approval' USING ERRCODE='42501'; END IF;
     IF op='wise.approve' THEN
       decision=record_fact(i.id,ch.id,jsonb_build_object('merchant',ch.merchant,'environment',ch.environment,
        'provider','wise','balance',ch.settings->>'balance','currency','USD','transaction',review.transaction_id,
        'amount',review.amount::text,'state','paid','reference',i.reference,'at',now()),true);
       IF decision<>'settled' THEN RAISE EXCEPTION 'duplicate receipt' USING ERRCODE='P4014'; END IF;
     END IF;
     IF op='wise.reject' THEN
       -- A synthetic manual-review notification carries no credited
       -- transfer. Never discard a real paid fact on proposal rejection.
       IF ch.environment='sandbox' THEN
          UPDATE payment_exceptions SET resolved_at=clock_timestamp()
          WHERE order_id=o.id AND cause='review' AND resolved_at IS NULL
            AND coalesce(evidence->>'state','review')='review';
       END IF;
       IF EXISTS(SELECT FROM payment_exceptions WHERE order_id=o.id AND amount>0 AND resolved_at IS NULL) THEN
         UPDATE orders SET revision=revision+1 WHERE id=o.id;
         UPDATE payment_intents SET note='reconciling' WHERE id=i.id;
       ELSIF i.quote_until<=now() THEN
         PERFORM close_unpaid(o,'expired');
       ELSE
         UPDATE payment_intents SET state=CASE WHEN external_id IS NULL THEN 'queued' ELSE 'pending' END,
          attempts=0,note='',lease=NULL,lease_until=NULL,next_at=now() WHERE id=i.id;
         UPDATE orders SET status='pending',revision=revision+1 WHERE id=o.id;
       END IF;
       PERFORM checkout_event(o.id,'wise_rejected',jsonb_build_object('id',review.id,'actor',actor_name));
     END IF;
     UPDATE wise_reviews SET state=CASE WHEN op='wise.approve' THEN 'approved' ELSE 'rejected' END,reviewer=actor_name WHERE id=review.id;
   END IF;
 ELSE RAISE EXCEPTION 'unsupported' USING ERRCODE='22023'; END IF;
 RETURN jsonb_build_object('id',o.id,'operation_id',rid);
END $$;

CREATE OR REPLACE FUNCTION unmatched_transfers(page_offset integer) RETURNS jsonb
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
 SELECT coalesce(jsonb_agg(row_data),'[]') FROM (
   SELECT jsonb_build_object('transaction_id',e.transaction_id,'amount',e.amount::text,
     'cause',e.cause,'order_id',e.order_id,'at',e.created_at,'recipient',ch.settings->>'balance') AS row_data
   FROM payment_exceptions e JOIN payment_channels ch ON e.channel_id=ch.id
   WHERE ch.kind='wise' AND e.resolved_at IS NULL AND NOT EXISTS(SELECT FROM receipts r WHERE r.environment=ch.environment
    AND r.provider=ch.kind AND r.merchant=ch.merchant AND r.transaction_id=e.transaction_id)
   ORDER BY e.id DESC LIMIT 50 OFFSET page_offset
 ) pending
$$;
