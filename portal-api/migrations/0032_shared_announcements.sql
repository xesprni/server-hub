-- One publication, one body. Publication ids change on each re-listing.
ALTER TABLE announcements ADD COLUMN publication uuid UNIQUE, ADD COLUMN published_at timestamptz;
CREATE INDEX announcement_order ON announcements(created_at DESC,id);
CREATE INDEX live_publications ON announcements(published_at DESC,publication) WHERE published;
CREATE TABLE announcement_reads (
 customer_id uuid NOT NULL REFERENCES customers, notice_id uuid NOT NULL REFERENCES announcements,
 revision bigint NOT NULL, read_at timestamptz, legacy_id uuid UNIQUE, legacy_at timestamptz,
 PRIMARY KEY(customer_id,notice_id,revision),
 CHECK(read_at IS NOT NULL OR legacy_id IS NOT NULL)
);
REVOKE ALL ON announcement_reads FROM PUBLIC;
UPDATE announcements a SET publication=gen_random_uuid(),
 published_at=coalesce((SELECT min(m.created_at) FROM inbox_items m
    WHERE m.notice_id=a.id AND m.notice_version=a.revision),a.created_at) WHERE published;
ALTER TABLE announcements ADD CHECK (NOT published OR (publication IS NOT NULL AND published_at IS NOT NULL));
-- Keep historical ids scoped to their original recipients, including
-- timestamps and old revisions. Move no personal or transactional message.
WITH moved AS (DELETE FROM inbox_items WHERE notice_id IS NOT NULL RETURNING *)
 INSERT INTO announcement_reads(customer_id,notice_id,revision,read_at,legacy_id,legacy_at)
 SELECT customer_id,notice_id,notice_version,read_at,id,created_at FROM moved;
ALTER TABLE inbox_items ADD CHECK (notice_id IS NULL AND notice_version IS NULL);

CREATE OR REPLACE FUNCTION inbox(proof bytea,op text,arg jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE c uuid; scope text=coalesce(arg->>'filter','all'); result jsonb;
 lim integer=least(20,cents(coalesce(arg->>'limit','20'))::integer);
 requested bigint=cents(coalesce(arg->>'offset','0')); chosen uuid=(arg->>'id')::uuid;
 anchor uuid=(arg->>'anchor')::uuid; stamp timestamptz=(arg->>'stamp')::timestamptz;
BEGIN
 IF op='count' THEN
   -- This branch is intrinsically passive, even without any browser header.
   SELECT u.id INTO c FROM customers u JOIN sessions s ON s.customer_id=u.id
    WHERE s.shop_proof=sha256(proof) AND u.verified AND NOT u.frozen AND NOT s.revoked
      AND s.expires_at>clock_timestamp() AND s.last_seen>clock_timestamp()-interval '30 minutes'
    FOR SHARE OF u,s;
   IF NOT FOUND THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='P4002'; END IF;
   RETURN jsonb_build_object('unread',
    (SELECT count(*) FROM inbox_items WHERE customer_id=c AND read_at IS NULL) +
    (SELECT count(*) FROM announcements a WHERE a.published AND NOT EXISTS (
       SELECT FROM announcement_reads r WHERE r.customer_id=c AND r.notice_id=a.id
        AND r.revision=a.revision AND r.read_at IS NOT NULL)));
 ELSIF op='list' THEN c=shop_reader(proof);
 ELSE
   c=shop_actor(proof);
   IF op='all' THEN
     UPDATE inbox_items SET read_at=clock_timestamp() WHERE customer_id=c AND read_at IS NULL;
   ELSIF op='read' THEN
     UPDATE inbox_items SET read_at=coalesce(read_at,clock_timestamp()) WHERE customer_id=c AND id=chosen;
     IF FOUND THEN RETURN '{"ok":true}'; END IF;
   ELSE RAISE EXCEPTION 'invalid' USING ERRCODE='22023'; END IF;
   -- Serialize a mark against withdrawal. A new revision never inherits a
   -- previous read, and a withdrawn or foreign alias cannot create a mark.
   INSERT INTO announcement_reads AS old(customer_id,notice_id,revision,read_at)
    SELECT c,a.id,a.revision,clock_timestamp() FROM announcements a
     LEFT JOIN announcement_reads r ON r.customer_id=c AND r.notice_id=a.id AND r.revision=a.revision
    WHERE a.published AND (op='all' AND r.read_at IS NULL OR op='read' AND coalesce(r.legacy_id,a.publication)=chosen)
    ORDER BY a.id FOR SHARE OF a
    ON CONFLICT(customer_id,notice_id,revision) DO UPDATE SET read_at=coalesce(old.read_at,excluded.read_at);
   IF op='read' AND NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE='P4004'; END IF;
   RETURN '{"ok":true}';
 END IF;
 IF scope NOT IN ('all','unread','system','billing','expiry','security','alerts') OR lim<1 OR
    (stamp IS NULL)<>(anchor IS NULL) THEN RAISE EXCEPTION 'invalid scope' USING ERRCODE='22023'; END IF;
 -- Rank only metadata. Fetch message bodies for the requested page alone.
 WITH visible AS MATERIALIZED (
   SELECT m.id,m.created_at,m.category,m.read_at,NULL::uuid AS notice FROM inbox_items m WHERE m.customer_id=c
   UNION ALL
   SELECT coalesce(r.legacy_id,a.publication),coalesce(r.legacy_at,a.published_at),'system',r.read_at,a.id
    FROM announcements a LEFT JOIN announcement_reads r
      ON r.customer_id=c AND r.notice_id=a.id AND r.revision=a.revision WHERE a.published
 ), filtered AS MATERIALIZED (
   SELECT * FROM visible WHERE scope='all' OR (scope='unread' AND read_at IS NULL)
      OR category=scope OR (scope='alerts' AND category IN ('expiry','security'))
 ), boundary AS (
   SELECT CASE WHEN anchor IS NULL THEN requested
     WHEN arg->>'direction'='newer' THEN greatest(0,count(*) FILTER
       (WHERE created_at>stamp OR created_at=stamp AND id<anchor)-lim)
     ELSE count(*) FILTER (WHERE created_at>stamp OR created_at=stamp AND id<=anchor) END AS pos
    FROM filtered
 ), page AS (
   SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT lim OFFSET (SELECT pos FROM boundary)
 ), requested_rows AS (
    SELECT * FROM page UNION SELECT * FROM visible WHERE id=chosen
 ), rendered AS MATERIALIZED (
    SELECT p.id,p.created_at,jsonb_build_object('id',p.id,'category',p.category,
     'template',coalesce(m.template,'notice'),'content',coalesce(a.translations,m.content),
     'created_at',p.created_at,'read',p.read_at IS NOT NULL,'action',coalesce(m.action,''),
     'target',coalesce(m.service_id,m.order_id)) AS item
    FROM requested_rows p LEFT JOIN inbox_items m ON p.notice IS NULL AND m.id=p.id AND m.customer_id=c
     LEFT JOIN announcements a ON a.id=p.notice
 )
 SELECT jsonb_build_object('unread',(SELECT count(*) FROM visible WHERE read_at IS NULL),
    'total',(SELECT count(*) FROM filtered),'offset',(SELECT pos FROM boundary),
    'selected',(SELECT item FROM rendered WHERE id=chosen),
    'items',coalesce((SELECT jsonb_agg(r.item ORDER BY r.created_at DESC,r.id)
      FROM rendered r JOIN page p USING(id)),'[]')) INTO result;
 RETURN result;
END $$;

CREATE OR REPLACE FUNCTION customer_ops(op text,arg jsonb,who text,groups_allowed text[],global_scope boolean) RETURNS jsonb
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
      RETURN (SELECT coalesce(jsonb_agg(to_jsonb(n) ORDER BY n.created_at DESC,n.id),'[]') FROM
        (SELECT id,created_at,revision,published,translations FROM announcements ORDER BY created_at DESC,id
         LIMIT CASE WHEN arg->>'limit'='21' THEN 21 ELSE 20 END OFFSET cents(coalesce(arg->>'offset','0'))) n);
    ELSIF op='products.announce' AND arg->>'resource' IS NULL AND expected=0 THEN
      INSERT INTO announcements(translations) VALUES(notice_text(arg->'translations')) RETURNING * INTO a;
    ELSE
      SELECT * INTO a FROM announcements WHERE id=(arg->>'resource')::uuid FOR UPDATE;
      IF NOT FOUND OR expected<>a.revision THEN RAISE EXCEPTION 'stale' USING ERRCODE='P4003'; END IF;
      IF op='products.announce' AND NOT a.published THEN
        UPDATE announcements SET translations=notice_text(arg->'translations'),revision=revision+1 WHERE id=a.id RETURNING * INTO a;
      ELSIF op IN ('products.broadcast','products.withdraw') AND a.published=(op='products.withdraw') THEN
        UPDATE announcements SET published=NOT published,revision=revision+1,
            publication=CASE WHEN NOT published THEN gen_random_uuid() END,
            published_at=CASE WHEN NOT published THEN clock_timestamp() END
          WHERE id=a.id RETURNING * INTO a;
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
