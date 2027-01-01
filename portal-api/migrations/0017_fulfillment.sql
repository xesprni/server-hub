CREATE OR REPLACE FUNCTION claim_delivery() RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE j fulfillment_jobs; token uuid=gen_random_uuid();
BEGIN
 -- Claim the parent first, including for the overdue sweep. Avoid
 -- waiting on other workers and never take over an unexpired lease.
 FOR j IN SELECT f.* FROM orders o JOIN fulfillment_jobs f ON o.id=f.order_id
   WHERE f.state IN ('ready','leased','retry')
   AND f.created_at<=now()-make_interval(secs=>(SELECT alert_seconds FROM commerce_policy))
   AND coalesce(f.lease_until,'-infinity')<=now()
   ORDER BY f.created_at LIMIT 32 FOR UPDATE OF o,f SKIP LOCKED LOOP
   UPDATE fulfillment_jobs SET state='alert',lease=NULL,lease_until=NULL,error_code='delivery_overdue'
     WHERE order_id=j.order_id;
   UPDATE orders SET revision=revision+1 WHERE id=j.order_id;
   PERFORM checkout_event(j.order_id,'delivery_overdue',jsonb_build_object('attempts',j.attempts,'revoke',j.revoke));
 END LOOP;
 SELECT f.* INTO j FROM orders o JOIN fulfillment_jobs f ON f.order_id=o.id
 WHERE f.state IN ('ready','retry','leased') AND f.next_at<=now()
   AND coalesce(f.lease_until,'-infinity')<=now()
   AND f.created_at>now()-make_interval(secs=>(SELECT alert_seconds FROM commerce_policy))
   ORDER BY f.created_at LIMIT 1 FOR UPDATE OF o,f SKIP LOCKED;
 IF NOT FOUND THEN RETURN NULL; END IF;
 UPDATE fulfillment_jobs SET state='leased',attempts=attempts+1,lease=token,lease_until=now()+interval '45 seconds' WHERE order_id=j.order_id;
 RETURN jsonb_build_object('order_id',j.order_id,'lease',token);
END $$;

CREATE OR REPLACE FUNCTION report_delivery_failure(target uuid,token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,portal,pg_temp AS $$
BEGIN
 PERFORM 1 FROM orders WHERE id=target FOR UPDATE;
 UPDATE fulfillment_jobs SET state='retry',lease=NULL,lease_until=NULL,
 next_at=now()+make_interval(secs=>least(120,attempts*5)),error_code='delivery_failed'
 WHERE order_id=target AND state='leased' AND lease=token AND lease_until>clock_timestamp();
 IF NOT FOUND THEN RETURN false; END IF;
 PERFORM checkout_event(target,'delivery_failed',jsonb_build_object('reason','transaction_rolled_back'));
 RETURN true;
END $$;

-- Invoked only by the private Hub worker, throughout one transaction.
-- The cross-schema bridge is installed by the separate grant job.
CREATE OR REPLACE FUNCTION deliver(target uuid,token uuid) RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE o orders; j fulfillment_jobs; line order_items; service customer_services; slot integer;
        sid uuid; expiry timestamptz; issued jsonb; previous timestamptz; after_rev bigint;
BEGIN
 SELECT * INTO STRICT o FROM orders WHERE id=target FOR UPDATE;
 SELECT * INTO j FROM fulfillment_jobs WHERE order_id=target AND lease=token AND state='leased' AND lease_until>clock_timestamp() FOR UPDATE;
 IF NOT FOUND THEN RETURN false; END IF;
 IF o.kind='topup' OR (NOT j.revoke AND o.status<>'paid') OR (j.revoke AND o.status<>'refunded') OR o.paid_at IS NULL
 THEN RETURN false; END IF;
 IF NOT j.revoke THEN
   PERFORM 1 FROM customers WHERE id=o.customer_id AND verified AND NOT frozen FOR SHARE NOWAIT;
   IF NOT FOUND THEN RAISE EXCEPTION 'restricted'; END IF;
 END IF;
 PERFORM pg_advisory_xact_lock(hashtext('routing:mutations'));
 FOR line IN SELECT * FROM order_items WHERE order_id=o.id ORDER BY id LOOP
  FOR slot IN 1..line.quantity LOOP
   IF j.revoke THEN
     SELECT * INTO STRICT service FROM customer_services WHERE customer_id=o.customer_id
       AND (id=o.service_id OR (line_id=line.id AND unit=slot)) FOR UPDATE;
     IF o.kind='renew' AND service.revision<>j.granted_revision THEN RAISE EXCEPTION 'later renewal'; END IF;
     PERFORM public.supply_service(service.id,line.snapshot,service.subscription_id,service.routing_link,
        coalesce(j.previous_expiry,now()),o.kind='purchase',true);
     UPDATE customer_services SET active=o.kind='renew',expires_at=coalesce(j.previous_expiry,now()),
       revision=revision+1 WHERE id=service.id;
   ELSIF o.kind='renew' THEN
     SELECT * INTO STRICT service FROM customer_services WHERE id=o.service_id AND customer_id=o.customer_id
        AND product_id=line.product_id AND active FOR UPDATE;
     previous=service.expires_at;
     expiry=greatest(previous,now())+make_interval(months=>line.months);
     PERFORM public.supply_service(service.id,line.snapshot,service.subscription_id,service.routing_link,expiry,false,false);
     UPDATE customer_services SET expires_at=expiry,revision=revision+1 WHERE id=service.id RETURNING revision INTO after_rev;
   ELSE
     sid=gen_random_uuid();
     expiry=now()+make_interval(months=>line.months);
     issued=public.supply_service(sid,line.snapshot,NULL::bigint,NULL::bigint,expiry,false,false);
     INSERT INTO customer_services(id,customer_id,line_id,unit,subscription_id,routing_link,product_id,snapshot,expires_at)
       VALUES(sid,o.customer_id,line.id,slot,(issued->>'subscription')::bigint,(issued->>'route')::bigint,line.product_id,line.snapshot,expiry);
   END IF;
  END LOOP;
 END LOOP;
 IF NOT j.revoke THEN
   UPDATE orders SET status='fulfilled',revision=revision+1 WHERE id=target;
 END IF;
 UPDATE fulfillment_jobs SET state='done',lease=NULL,lease_until=NULL,error_code='',
   previous_expiry=CASE WHEN j.revoke THEN j.previous_expiry ELSE previous END,
   granted_revision=CASE WHEN j.revoke THEN j.granted_revision ELSE after_rev END
  WHERE order_id=target;
 PERFORM checkout_event(target,CASE WHEN j.revoke THEN 'revoked' ELSE 'fulfilled' END);
 RETURN true;
END $$;
