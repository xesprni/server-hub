CREATE OR REPLACE FUNCTION service_center(proof bytea,op text,arg jsonb,idem uuid) RETURNS jsonb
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
 fingerprint=sha256(convert_to(jsonb_build_array(op,arg-ARRAY['plain_hash','route_hash','issuance'])::text,'UTF8'));
 SELECT * INTO saved FROM shop_requests WHERE customer_id=c AND operation='access' AND command_key=idem;
 IF FOUND THEN
   -- Legacy records cannot prove which operation consumed the key. Never
   -- re-execute them. Only the old unconfirmed reveal is unambiguous.
   IF (saved.request_hash<>fingerprint AND NOT (
        op='reveal' AND arg->'confirm' IS NOT DISTINCT FROM 'false'::jsonb AND
        saved.request_hash=sha256(convert_to((arg-ARRAY['plain_hash','route_hash','issuance'])::text,'UTF8'))))
      OR saved.result->>'version' IS DISTINCT FROM s.access_version::text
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
