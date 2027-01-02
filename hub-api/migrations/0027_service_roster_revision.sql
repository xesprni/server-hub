-- A paid offer pins a routing revision. A mechanical roster-only move can
-- advance the plan while the purchased contract remains immutable. Bind the
-- exception to one exact subscription, link, plan and new revision.
ALTER TABLE public.subscription_profiles
 ADD COLUMN order_revision bigint,
 ADD COLUMN roster_revision bigint,
 ADD CONSTRAINT subscription_roster_revision_pair CHECK (
  (order_revision IS NULL AND roster_revision IS NULL) OR
  (order_revision IS NOT NULL AND roster_revision IS NOT NULL AND
   order_revision >= 1 AND roster_revision > order_revision AND
   routing_plan_id IS NOT NULL AND routing_link_id IS NOT NULL)
 );

CREATE FUNCTION public.service_order_revision(sid bigint,lid bigint,pid bigint,actual bigint)
 RETURNS bigint LANGUAGE sql STABLE SECURITY INVOKER
 SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT coalesce((SELECT p.order_revision FROM public.subscription_profiles p
   WHERE p.subscription_id=sid AND p.routing_link_id=lid AND p.routing_plan_id=pid
    AND p.roster_revision=actual AND NOT p.deleted),actual)
$$;
REVOKE ALL ON FUNCTION public.service_order_revision(bigint,bigint,bigint,bigint) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.service_usage(sid uuid,sub bigint,lid bigint,grp_name text,plan_rev bigint)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('used',(b.up::numeric+b.down)::text,'quota',b.quota::text,
   'reset_at',CASE WHEN b.period>0 THEN to_timestamp(b.since+((floor(extract(epoch FROM statement_timestamp()))::bigint-b.since)/b.period+1)*b.period) END,
   'expires_at',to_timestamp(b.expires),'enabled',b.enabled,'allowed',b.active,
   'over',b.quota>0 AND b.up::numeric+b.down>=b.quota,'report_at',to_timestamp(n.reported),
   'synced',b.active AND coalesce(n.confirmed,false),'available',n.ready>0,
   'route',coalesce((SELECT p.spec->>'client' FROM routing_links l JOIN routing_plans p ON p.id=l.plan
    WHERE l.id=lid AND l.owner=b.name AND l.subscription=b.id AND l.kind='merged'
     AND p.grp=grp_name AND p.enabled AND public.service_order_revision(b.id,l.id,p.id,p.revision)=plan_rev AND NOT p.spec ? 'proxyGroups'
     AND p.spec->>'groupSubscription' IS NULL AND p.spec->>'client' IN ('mihomo','shadowrocket')
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(p.spec->'sources') item WHERE NOT EXISTS(
       SELECT FROM routing_sources x WHERE x.id=(item->>'id')::bigint AND x.enabled AND NOT x.deleted
        AND NOT x.draft AND x.active<>'' AND x.grp IN ('*',grp_name)))),''))
 FROM balances b CROSS JOIN LATERAL (
   SELECT count(*) FILTER (WHERE enabled AND ready AND NOT revoked) ready,max(ack_at) reported,
     bool_and(kernel_running IS TRUE AND coalesce(sub=ANY(applied_ids),false) AND coalesce(ack_at,0)>extract(epoch FROM now())-180
       AND coalesce(credential_proofs->>sub::text,'')=encode(sha256(convert_to('hub-applied:'||sub||':'||b.credential,'UTF8')),'hex')) confirmed
   FROM nodes WHERE (grp=ANY(b.groups) OR id=ANY(b.nodes)) AND NOT revoked AND enabled AND ready
 ) n WHERE b.id=sub AND b.name='svc-'||sid AND EXISTS (SELECT FROM subscriptions s WHERE s.id=b.id AND s.groups=ARRAY[grp_name] AND cardinality(s.nodes)=0)
$$;
