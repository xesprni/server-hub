CREATE TABLE announcements(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), revision bigint NOT NULL DEFAULT 1,
 translations jsonb NOT NULL, published boolean NOT NULL DEFAULT false, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE inbox_items(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), customer_id uuid NOT NULL REFERENCES customers,
 event_key text NOT NULL, category text NOT NULL CHECK(category IN ('system','billing','expiry','security')),
 template text NOT NULL, content jsonb NOT NULL DEFAULT '{}',
 service_id uuid, order_id uuid, notice_id uuid REFERENCES announcements, notice_version bigint,
 action text NOT NULL DEFAULT '' CHECK(action IN ('','order','service','renew')),
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), read_at timestamptz,
 UNIQUE(customer_id,event_key),
 FOREIGN KEY(service_id,customer_id) REFERENCES customer_services(id,customer_id),
 FOREIGN KEY(order_id,customer_id) REFERENCES orders(id,customer_id),
 CHECK((action='order')=(order_id IS NOT NULL)),
 CHECK((action IN ('service','renew'))=(service_id IS NOT NULL))
);
CREATE INDEX inbox_recency ON inbox_items(customer_id,created_at DESC,id);
CREATE INDEX inbox_unread ON inbox_items(customer_id,created_at DESC,id) WHERE read_at IS NULL;
CREATE INDEX inbox_notice ON inbox_items(notice_id) WHERE notice_id IS NOT NULL;
ALTER TABLE customer_services ADD COLUMN remind_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX reminder_due ON customer_services(remind_at,id) WHERE active AND NOT paused;

-- The journal event, its effect and its notification either all commit or
-- all roll back. The source key is stable on replay across workers.
CREATE FUNCTION notify_event() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o orders; svc uuid; k text=NEW.kind;
BEGIN
 IF k NOT IN ('paid','fulfilled','refund_succeeded','wise_rejected','access_rotate','access_reset') THEN RETURN NEW; END IF;
 SELECT * INTO STRICT o FROM orders WHERE id=NEW.order_id;
 IF k IN ('access_rotate','access_reset') THEN
   INSERT INTO inbox_items(customer_id,event_key,category,template,service_id,action)
    VALUES(o.customer_id,'access:'||(NEW.details->>'service')||':'||(NEW.details->>'version'),'security',k,
     (NEW.details->>'service')::uuid,'service') ON CONFLICT DO NOTHING;
 ELSIF k='fulfilled' THEN
    FOR svc IN SELECT s.id FROM customer_services s JOIN order_items l ON l.id=s.line_id
       WHERE l.order_id=o.id OR s.id=o.service_id LOOP
       INSERT INTO inbox_items(customer_id,event_key,category,template,service_id,action)
        VALUES(o.customer_id,'fulfilled:'||o.id||':'||svc,'billing',k,svc,'service') ON CONFLICT DO NOTHING;
    END LOOP;
 ELSE
    INSERT INTO inbox_items(customer_id,event_key,category,template,order_id,action,content)
     VALUES(o.customer_id,k||':'||o.id||':'||coalesce(NEW.details->>'id',''),'billing',k,o.id,'order',
       jsonb_build_object('amount',CASE WHEN k='refund_succeeded' THEN
       (SELECT amount::text FROM refunds WHERE id=(NEW.details->>'id')::uuid AND order_id=o.id) ELSE o.total::text END))
     ON CONFLICT DO NOTHING;
    IF k='paid' AND EXISTS(SELECT FROM payment_channels WHERE id=o.channel_id AND kind='wise') THEN
       INSERT INTO inbox_items(customer_id,event_key,category,template,order_id,action)
        VALUES(o.customer_id,'wise:'||o.id,'billing','wise_confirmed',o.id,'order') ON CONFLICT DO NOTHING;
    END IF;
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER message_on_event AFTER INSERT ON shop_events FOR EACH ROW EXECUTE FUNCTION notify_event();

CREATE FUNCTION remind_services() RETURNS integer LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE s customer_services; info jsonb; n integer=0;
BEGIN
 FOR s IN SELECT * FROM customer_services WHERE active AND NOT paused AND remind_at<=now()
    ORDER BY remind_at,id LIMIT 100 FOR UPDATE SKIP LOCKED LOOP
   info=service_view(s);
   IF info->>'status' IN ('soon','over') THEN
     IF s.expires_at<=now()+interval '7 days' THEN
       INSERT INTO inbox_items(customer_id,event_key,category,template,service_id,action,content)
        VALUES(s.customer_id,'soon:'||s.id||':'||extract(epoch FROM s.expires_at),'expiry','soon',s.id,'renew',
         jsonb_build_object('expires_at',s.expires_at)) ON CONFLICT DO NOTHING;
     END IF;
     IF info->>'status'='over' THEN
       INSERT INTO inbox_items(customer_id,event_key,category,template,service_id,action)
        VALUES(s.customer_id,'over:'||s.id||':'||coalesce(info->>'reset_at','once'),'expiry','over',s.id,'service')
        ON CONFLICT DO NOTHING;
     END IF;
   END IF;
   UPDATE customer_services SET remind_at=now()+interval '5 minutes' WHERE id=s.id;
   n=n+1;
 END LOOP;
 RETURN n;
END $$;

CREATE FUNCTION inbox(proof bytea,op text,arg jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
 SET search_path=pg_catalog,portal,pg_temp AS $$
DECLARE c uuid; scope text=coalesce(arg->>'filter','all'); result jsonb;
 lim integer=least(20,cents(coalesce(arg->>'limit','20'))::integer);
BEGIN
 IF op='list' THEN c=shop_reader(proof);
 ELSE
   c=shop_actor(proof);
   IF op='all' THEN
     UPDATE inbox_items SET read_at=clock_timestamp() WHERE customer_id=c AND read_at IS NULL;
   ELSIF op='read' THEN
     UPDATE inbox_items SET read_at=coalesce(read_at,clock_timestamp()) WHERE customer_id=c AND id=(arg->>'id')::uuid;
     IF NOT FOUND THEN RAISE EXCEPTION 'not found' USING ERRCODE='P4004'; END IF;
   ELSE RAISE EXCEPTION 'invalid' USING ERRCODE='22023'; END IF;
   RETURN '{"ok":true}';
 END IF;
 IF scope NOT IN ('all','unread','system','billing','expiry','security') OR lim<1 THEN
  RAISE EXCEPTION 'invalid scope' USING ERRCODE='22023'; END IF;
 WITH visible AS MATERIALIZED (
   SELECT m.* FROM inbox_items m LEFT JOIN announcements a ON m.notice_id=a.id
   WHERE customer_id=c AND (notice_id IS NULL OR (a.published AND a.revision=m.notice_version))
 ), filtered AS (
   SELECT * FROM visible WHERE scope='all' OR (scope='unread' AND read_at IS NULL) OR category=scope
 ), page AS (SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT lim OFFSET cents(coalesce(arg->>'offset','0')))
 SELECT jsonb_build_object('unread',(SELECT count(*) FROM visible WHERE read_at IS NULL),
    'total',(SELECT count(*) FROM filtered),'items',coalesce((SELECT jsonb_agg(
       jsonb_build_object('id',id,'category',category,'template',template,'content',content,
        'created_at',created_at,'read',read_at IS NOT NULL,'action',action,'target',coalesce(service_id,order_id))
        ORDER BY created_at DESC,id) FROM page),'[]')) INTO result;
 RETURN result;
END $$;
REVOKE ALL ON FUNCTION inbox(bytea,text,jsonb),remind_services() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION inbox(bytea,text,jsonb) TO portal_runtime;
GRANT EXECUTE ON FUNCTION remind_services() TO hub_fulfill;
