-- Keep individual categories for API compatibility. The portal's combined
-- tab must count and page one ordered result, scoped to the current owner.
CREATE OR REPLACE FUNCTION inbox(proof bytea,op text,arg jsonb) RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER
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
 IF scope NOT IN ('all','unread','system','billing','expiry','security','alerts') OR lim<1 THEN
  RAISE EXCEPTION 'invalid scope' USING ERRCODE='22023'; END IF;
 WITH visible AS MATERIALIZED (
   SELECT m.* FROM inbox_items m LEFT JOIN announcements a ON m.notice_id=a.id
   WHERE customer_id=c AND (notice_id IS NULL OR (a.published AND a.revision=m.notice_version))
 ), filtered AS (
   SELECT * FROM visible WHERE scope='all' OR (scope='unread' AND read_at IS NULL)
      OR category=scope OR (scope='alerts' AND category IN ('expiry','security'))
 ), page AS (SELECT * FROM filtered ORDER BY created_at DESC,id LIMIT lim OFFSET cents(coalesce(arg->>'offset','0')))
 SELECT jsonb_build_object('unread',(SELECT count(*) FROM visible WHERE read_at IS NULL),
    'total',(SELECT count(*) FROM filtered),'items',coalesce((SELECT jsonb_agg(
       jsonb_build_object('id',id,'category',category,'template',template,'content',content,
        'created_at',created_at,'read',read_at IS NOT NULL,'action',action,'target',coalesce(service_id,order_id))
        ORDER BY created_at DESC,id) FROM page),'[]')) INTO result;
 RETURN result;
END $$;
