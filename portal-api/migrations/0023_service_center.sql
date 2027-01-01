-- Also retire null-proof sessions created by a legacy process during
-- a rolling deployment after the original P2 backfill.
UPDATE sessions SET revoked=true WHERE NOT revoked AND shop_proof IS NULL;
-- Billing revision describes term order only. Never change it for access
-- controls, otherwise a legitimate renewal reversal could no longer run.
ALTER TABLE customer_services
 ADD COLUMN access_version bigint NOT NULL DEFAULT 1,
 ADD COLUMN issuance uuid,
 ADD COLUMN paused boolean NOT NULL DEFAULT false,
 ADD COLUMN reset_at timestamptz;
CREATE INDEX service_by_route ON customer_services(routing_link) WHERE routing_link IS NOT NULL;
CREATE INDEX customer_write_window ON shop_requests(customer_id,created_at DESC);

CREATE FUNCTION managed_resource(resource text,target bigint) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
 SELECT EXISTS(SELECT FROM customer_services WHERE (resource='subscriptions' AND subscription_id=target)
  OR (resource='routing_links' AND routing_link=target))
$$;
CREATE FUNCTION check_binding(link bigint,sub bigint,group_name text,rev bigint) RETURNS boolean
 LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
 SELECT EXISTS(SELECT FROM customer_services s JOIN customers c ON c.id=s.customer_id
   WHERE s.routing_link=link AND s.subscription_id=sub AND s.active AND NOT s.paused
   AND s.issuance IS NOT NULL AND s.expires_at>now() AND c.verified AND NOT c.frozen
   AND s.snapshot->>'group_code'=group_name AND (s.snapshot->>'routing_revision')::bigint=rev)
$$;

CREATE FUNCTION service_view(s customer_services) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
DECLARE u jsonb; line order_items; stage text;
BEGIN
 SELECT * INTO STRICT line FROM order_items WHERE id=s.line_id;
 u=public.service_usage(s.id,s.subscription_id,s.routing_link,s.snapshot->>'group_code',(s.snapshot->>'routing_revision')::bigint);
 IF u IS NULL THEN RAISE EXCEPTION 'binding unavailable' USING ERRCODE='P4004'; END IF;
 stage=CASE WHEN NOT s.active THEN 'revoked'
  WHEN s.expires_at<=now() OR (u->>'expires_at')::timestamptz<=now() THEN 'expired'
  WHEN s.paused OR u->>'enabled'<>'true' THEN 'paused'
  WHEN u->>'over'='true' THEN 'over'
  WHEN s.expires_at<=now()+interval '7 days' THEN 'soon' ELSE 'active' END;
 RETURN u||jsonb_build_object('status',stage,'id',s.id,'offer',public_offer(s.snapshot),
   'active',s.active AND NOT s.paused,'revision',s.revision,'access_version',s.access_version,
   'reset_at_request',s.reset_at,'order_id',line.order_id,'locked',EXISTS(
    SELECT FROM orders o WHERE (o.id=line.order_id OR o.service_id=s.id)
      AND (o.status='refunding' OR (o.status='refunded' AND EXISTS(
       SELECT FROM fulfillment_jobs j WHERE j.order_id=o.id AND j.revoke AND j.state<>'done')))));
END $$;

CREATE FUNCTION service_center(proof bytea,op text,arg jsonb,idem uuid) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE c uuid; s customer_services; info jsonb; saved shop_requests; issued uuid;
 fingerprint bytea; action text; v bigint; target uuid=(arg->>'id')::uuid;
BEGIN
 IF op IN ('list','usage') THEN
   c=shop_reader(proof);
   IF op='list' THEN
    RETURN (SELECT coalesce(jsonb_agg(service_view(x) ORDER BY x.expires_at DESC,x.id),'[]') FROM
      (SELECT * FROM customer_services WHERE customer_id=c ORDER BY expires_at DESC,id LIMIT 20
        OFFSET cents(coalesce(arg->>'offset','0'))) x);
   END IF;
   SELECT * INTO s FROM customer_services WHERE customer_id=c AND id=target;
   IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE='P4004'; END IF;
   RETURN service_view(s);
 END IF;
 c=shop_actor(proof);
 IF op NOT IN ('reveal','rotate','reset') OR idem IS NULL OR arg->>'mode' IS NULL
    OR arg->>'mode' NOT IN ('smart','nodes') OR (op<>'reveal' AND arg->>'confirm' IS DISTINCT FROM 'true')
 THEN RAISE EXCEPTION 'invalid command' USING ERRCODE='22023'; END IF;
 -- The audit event references the purchase order. Match the order-first
 -- lock sequence of reversal admission before locking its service.
 PERFORM 1 FROM orders WHERE id=(SELECT l.order_id FROM customer_services cs JOIN order_items l ON l.id=cs.line_id
   WHERE cs.id=target AND cs.customer_id=c) FOR KEY SHARE;
 SELECT * INTO s FROM customer_services WHERE customer_id=c AND id=target FOR UPDATE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE='P4004'; END IF;
 info=service_view(s);
 IF info->>'status' NOT IN ('active','soon') OR info->>'allowed'<>'true' OR info->>'available'<>'true'
   OR info->>'locked'='true' OR (arg->>'mode'='smart' AND info->>'route' NOT IN ('mihomo','shadowrocket'))
 THEN RAISE EXCEPTION 'inactive' USING ERRCODE='P4003'; END IF;
 fingerprint=sha256(convert_to((arg-ARRAY['plain_hash','route_hash','issuance'])::text,'UTF8'));
 SELECT * INTO saved FROM shop_requests WHERE customer_id=c AND operation='access' AND command_key=idem;
 IF FOUND THEN
   IF saved.request_hash<>fingerprint OR saved.result->>'version' IS DISTINCT FROM s.access_version::text
   THEN RAISE EXCEPTION 'stale' USING ERRCODE='P4003'; END IF;
 ELSE
   IF s.access_version IS DISTINCT FROM (arg->>'expected')::bigint THEN RAISE EXCEPTION 'version' USING ERRCODE='P4003'; END IF;
   IF (SELECT count(*) FROM shop_requests WHERE customer_id=c AND operation='access'
       AND created_at>now()-interval '1 minute')>=12 THEN RAISE EXCEPTION 'rate' USING ERRCODE='P4029'; END IF;
   action=CASE WHEN op='reveal' AND s.issuance IS NULL THEN 'init' ELSE op END;
   IF action<>'reveal' THEN
     issued=(arg->>'issuance')::uuid;
     IF issued IS NULL OR s.issuance=issued THEN RAISE EXCEPTION 'invalid issuance' USING ERRCODE='22023'; END IF;
     PERFORM public.service_change(s.id,s.subscription_id,s.routing_link,s.snapshot->>'group_code',action,arg->>'plain_hash',arg->>'route_hash');
     UPDATE customer_services SET issuance=issued,access_version=access_version+1,
      reset_at=CASE WHEN action='reset' THEN clock_timestamp() ELSE reset_at END WHERE id=s.id RETURNING * INTO s;
   END IF;
   INSERT INTO shop_requests(customer_id,operation,command_key,request_hash,result)
      VALUES(c,'access',idem,fingerprint,jsonb_build_object('version',s.access_version));
   PERFORM checkout_event((info->>'order_id')::uuid,'access_'||op,
      jsonb_build_object('service',s.id,'version',s.access_version,'mode',arg->>'mode'));
   IF op<>'reveal' THEN INSERT INTO security_events(customer_id,action) VALUES(c,'access_'||op); END IF;
 END IF;
 RETURN jsonb_build_object('issuance',s.issuance,'version',s.access_version,'synced',service_view(s)->'synced');
END $$;

-- Pausing a plan cannot be bypassed by admitting a renewal.
CREATE FUNCTION guard_pause() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF NEW.kind='renew' AND EXISTS(SELECT FROM customer_services WHERE id=NEW.service_id AND paused FOR UPDATE)
 THEN RAISE EXCEPTION 'paused' USING ERRCODE='P4003'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER paused_renewal BEFORE INSERT ON orders FOR EACH ROW EXECUTE FUNCTION guard_pause();
REVOKE ALL ON FUNCTION service_center(bytea,text,jsonb,uuid),managed_resource(text,bigint),
 check_binding(bigint,bigint,text,bigint) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION service_center(bytea,text,jsonb,uuid) TO portal_runtime;
GRANT EXECUTE ON FUNCTION managed_resource(text,bigint),check_binding(bigint,bigint,text,bigint) TO hub_app;
