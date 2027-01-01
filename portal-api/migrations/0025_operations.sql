-- All destinations are typed references. No link, markup or HTML is
-- accepted from a sender. The composite foreign keys enforce ownership.
CREATE FUNCTION notice_text(content jsonb) RETURNS jsonb LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE tag text; block jsonb;
BEGIN
 IF jsonb_typeof(content) IS DISTINCT FROM 'object' OR (SELECT count(*) FROM jsonb_object_keys(content))<>6 THEN
   RAISE EXCEPTION 'six translations required' USING ERRCODE='22023'; END IF;
 FOREACH tag IN ARRAY ARRAY['zh-CN','zh-TW','en','ja','ko','ru'] LOOP
  block=content->tag;
  IF jsonb_typeof(block->'title') IS DISTINCT FROM 'string' OR jsonb_typeof(block->'body') IS DISTINCT FROM 'string'
    OR block-ARRAY['title','body']<>'{}' OR length(btrim(block->>'title')) NOT BETWEEN 1 AND 100
    OR length(btrim(block->>'body')) NOT BETWEEN 1 AND 1200 OR block::text~'[<>]'
  THEN RAISE EXCEPTION 'invalid translation' USING ERRCODE='22023'; END IF;
 END LOOP;
 RETURN content;
END $$;

CREATE FUNCTION customer_ops(op text,arg jsonb,who text,groups_allowed text[],global_scope boolean) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE s customer_services; c uuid; a announcements; expected bigint=(arg->>'expected')::bigint;
 dest text=coalesce(arg->>'action',''); target uuid=(arg->>'target_id')::uuid;

BEGIN
 IF op IS NULL OR session_user<>'hub_app' OR global_scope IS NULL OR groups_allowed IS NULL OR NOT public.service_role(who,op,global_scope,groups_allowed)
 THEN RAISE EXCEPTION 'denied' USING ERRCODE='42501'; END IF;
 IF op NOT LIKE '%.read' AND op NOT LIKE '%.detail' AND
    (expected IS NULL OR coalesce(length(btrim(arg->>'reason')),0) NOT BETWEEN 1 AND 150)
 THEN RAISE EXCEPTION 'missing decision' USING ERRCODE='22023'; END IF;
 IF op LIKE 'products.%' THEN
    IF NOT global_scope THEN RAISE EXCEPTION 'global role' USING ERRCODE='42501'; END IF;
    IF op='products.notices.read' THEN
      RETURN (SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC),'[]') FROM announcements n);
    ELSIF op='products.announce' AND arg->>'resource' IS NULL AND expected=0 THEN
      INSERT INTO announcements(translations) VALUES(notice_text(arg->'translations')) RETURNING * INTO a;
    ELSE
      SELECT * INTO a FROM announcements WHERE id=(arg->>'resource')::uuid FOR UPDATE;
      IF NOT FOUND OR expected<>a.revision THEN RAISE EXCEPTION 'stale' USING ERRCODE='P4003'; END IF;
      IF op='products.announce' AND NOT a.published THEN
        UPDATE announcements SET translations=notice_text(arg->'translations'),revision=revision+1 WHERE id=a.id RETURNING * INTO a;
      ELSIF op IN ('products.broadcast','products.withdraw') AND a.published=(op='products.withdraw') THEN
        UPDATE announcements SET published=NOT published,revision=revision+1 WHERE id=a.id RETURNING * INTO a;
        IF a.published THEN
          INSERT INTO inbox_items(customer_id,event_key,category,template,notice_id,notice_version,content)
            SELECT id,'announcement:'||a.id||':'||a.revision,'system','notice',a.id,a.revision,a.translations
            FROM customers WHERE verified ON CONFLICT DO NOTHING;
        END IF;
      ELSE RAISE EXCEPTION 'notice changed' USING ERRCODE='P4003'; END IF;
    END IF;
    RETURN jsonb_build_object('id',a.id,'revision',a.revision);
 END IF;
 IF op='customers.binding.detail' THEN
    SELECT * INTO s FROM customer_services WHERE subscription_id=(arg->>'resource')::bigint;
    IF NOT FOUND OR NOT (global_scope OR coalesce(s.snapshot->>'group_code'=ANY(groups_allowed),false))
      THEN RETURN '{}'::jsonb; END IF;
    RETURN jsonb_build_object('customer_id',s.customer_id,'id',s.id);
 END IF;
 c=(arg->>'resource')::uuid;
 IF op='customers.services.read' THEN
   RETURN (SELECT coalesce(jsonb_agg(service_view(cs)||jsonb_build_object('subscription_id',cs.subscription_id::text)
      ORDER BY cs.expires_at DESC,cs.id),'[]')
     FROM customer_services cs WHERE customer_id=c AND (global_scope OR cs.snapshot->>'group_code'=ANY(groups_allowed)));
 END IF;
 PERFORM 1 FROM customers WHERE id=c AND verified FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
 IF op='customers.notify' THEN
   IF NOT global_scope THEN RAISE EXCEPTION 'global role' USING ERRCODE='42501'; END IF;
   IF expected<>(SELECT revision FROM customers WHERE id=c) THEN RAISE EXCEPTION 'changed' USING ERRCODE='P4003'; END IF;
   IF dest NOT IN ('','service','renew','order') OR (dest='')<>(target IS NULL) OR arg ?| ARRAY['url','href','redirect','path']
    THEN RAISE EXCEPTION 'action' USING ERRCODE='22023'; END IF;
   IF (dest='order' AND NOT EXISTS(SELECT FROM orders WHERE id=target AND customer_id=c)) OR
      (dest IN ('service','renew') AND NOT EXISTS(SELECT FROM customer_services WHERE id=target AND customer_id=c AND active))
    THEN RAISE EXCEPTION 'missing resource' USING ERRCODE='P4004'; END IF;
   INSERT INTO inbox_items(customer_id,event_key,category,template,content,action,order_id,service_id)
    VALUES(c,'direct:'||who||':'||(arg->>'command'),'system','notice',notice_text(arg->'translations'),dest,
    CASE WHEN dest='order' THEN target END,CASE WHEN dest IN ('service','renew') THEN target END);
   RETURN jsonb_build_object('id',c);
 END IF;
 IF op NOT IN ('customers.pause','customers.restore') THEN RAISE EXCEPTION 'unsupported' USING ERRCODE='22023'; END IF;
 PERFORM 1 FROM orders WHERE id=(SELECT l.order_id FROM customer_services cs JOIN order_items l ON l.id=cs.line_id
   WHERE cs.id=(arg->>'service_id')::uuid AND cs.customer_id=c) FOR KEY SHARE;
 SELECT * INTO s FROM customer_services WHERE customer_id=c AND id=(arg->>'service_id')::uuid FOR UPDATE;
 IF NOT FOUND OR NOT (global_scope OR coalesce(s.snapshot->>'group_code'=ANY(groups_allowed),false))
   THEN RAISE EXCEPTION 'missing' USING ERRCODE='P4004'; END IF;
 IF NOT s.active OR s.expires_at<=now() OR s.access_version<>expected OR s.paused<>(op='customers.restore')
   OR service_view(s)->>'locked'='true' OR EXISTS(SELECT FROM orders WHERE service_id=s.id AND status IN ('pending','processing','review','paid','refunding'))
   THEN RAISE EXCEPTION 'inactive or changed' USING ERRCODE='P4003'; END IF;
 PERFORM public.service_change(s.id,s.subscription_id,s.routing_link,s.snapshot->>'group_code',split_part(op,'.',2),NULL,NULL);
 UPDATE customer_services SET paused=NOT paused,access_version=access_version+1 WHERE id=s.id;
 INSERT INTO inbox_items(customer_id,event_key,category,template,service_id,action)
  VALUES(c,'control:'||s.id||':'||expected,'security',split_part(op,'.',2),s.id,'service');
 PERFORM checkout_event((SELECT order_id FROM order_items WHERE id=s.line_id),op,jsonb_build_object('actor',who,'service',s.id));
 RETURN jsonb_build_object('id',s.id,'version',s.access_version+1);
END $$;
REVOKE ALL ON FUNCTION customer_ops(text,jsonb,text,text[],boolean) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION customer_ops(text,jsonb,text,text[],boolean) TO hub_app;
