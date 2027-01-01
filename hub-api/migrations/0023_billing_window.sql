CREATE VIEW billing_window WITH (security_barrier=true) AS
WITH clock AS MATERIALIZED (SELECT floor(extract(epoch from statement_timestamp()))::bigint AS t)
SELECT s.id,s.name,s.token,s.credential,s.enabled,s.expires,s.quota,s.period,s.since,s.nodes,s.groups,s.changed,
least(coalesce(u.up,0),9223372036854775807)::bigint AS up,least(coalesce(u.down,0),9223372036854775807)::bigint AS down,
s.enabled AND (s.expires=0 OR s.expires>clock.t) AND
(s.quota=0 OR coalesce(u.up,0)+coalesce(u.down,0)<s.quota) AS active
FROM subscriptions s CROSS JOIN clock
CROSS JOIN LATERAL (SELECT CASE WHEN s.period=0 THEN s.since ELSE s.since+((clock.t-s.since)/s.period)*s.period END AS first) w
LEFT JOIN LATERAL (
 SELECT sum(up) up,sum(down) down FROM usage JOIN reports ON reports.id=usage.report
 WHERE subscription=s.id AND report>s.reset_report AND coalesce(billed_at,at)>=w.first
 AND (s.period=0 OR coalesce(billed_at,at)::numeric<w.first::numeric+s.period)
) u ON true;
REVOKE ALL ON billing_window FROM PUBLIC;
-- A standalone Hub applies the same time and quota limits. The commerce
-- deployment adds its restricted projection in the fulfillment transaction.
CREATE OR REPLACE VIEW balances WITH (security_barrier=true) AS SELECT * FROM billing_window;
CREATE OR REPLACE VIEW entitlements WITH (security_barrier=true) AS SELECT b.id AS subscription,n.id AS node,b.credential
FROM balances b JOIN nodes n ON n.id=ANY(b.nodes) OR n.grp=ANY(b.groups)
WHERE b.active AND n.enabled AND NOT n.revoked AND n.ready;

CREATE OR REPLACE FUNCTION public.service_usage(sid uuid,sub bigint,lid bigint,grp_name text,plan_rev bigint)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('used',(b.up::numeric+b.down)::text,'quota',b.quota::text,
   'reset_at',CASE WHEN b.period>0 THEN to_timestamp(b.since+((floor(extract(epoch FROM statement_timestamp()))::bigint-b.since)/b.period+1)*b.period) END,
   'expires_at',to_timestamp(b.expires),'enabled',b.enabled,'allowed',b.active,
   'over',b.quota>0 AND b.up::numeric+b.down>=b.quota,'report_at',to_timestamp(n.reported),
   'synced',b.active AND coalesce(n.confirmed,false),'available',n.ready>0,
   'route',coalesce((SELECT p.spec->>'client' FROM routing_links l JOIN routing_plans p ON p.id=l.plan
    WHERE l.id=lid AND l.owner=b.name AND l.subscription=b.id AND l.kind='merged'
     AND p.grp=grp_name AND p.enabled AND p.revision=plan_rev AND NOT p.spec ? 'proxyGroups'
     AND p.spec->>'groupSubscription' IS NULL AND p.spec->>'client' IN ('mihomo','shadowrocket')
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(p.spec->'sources') item WHERE NOT EXISTS(
       SELECT FROM routing_sources x WHERE x.id=(item->>'id')::bigint AND x.enabled AND NOT x.deleted
        AND NOT x.draft AND x.active<>'' AND x.grp IN ('*',grp_name)))),''))
 FROM balances b CROSS JOIN LATERAL (
   SELECT count(*) FILTER (WHERE enabled AND ready AND NOT revoked) ready,max(ack_at) reported,
     bool_and(kernel_running IS TRUE AND coalesce(sub=ANY(applied_ids),false) AND coalesce(ack_at,0)>extract(epoch FROM now())-180
       AND coalesce(credential_proofs->>sub::text,'')=encode(sha256(convert_to('hub-applied:'||sub||':'||b.credential,'UTF8')),'hex')) confirmed
   FROM nodes WHERE grp=grp_name AND NOT revoked AND enabled AND ready
 ) n WHERE b.id=sub AND b.name='svc-'||sid AND b.groups=ARRAY[grp_name] AND cardinality(b.nodes)=0
$$;
