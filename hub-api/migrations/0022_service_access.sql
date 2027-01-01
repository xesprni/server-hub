-- Never publish the per-credential acknowledgement in node inventory.
ALTER TABLE nodes ADD COLUMN credential_proofs jsonb NOT NULL DEFAULT '{}';

-- Only the portal owner may invoke these two bridges. It has no underlying
-- Hub table rights. Bind all reads and mutations to the fulfillment identity.
CREATE FUNCTION public.service_usage(sid uuid,sub bigint,lid bigint,grp_name text,plan_rev bigint)
 RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT jsonb_build_object('used',(b.up::numeric+b.down)::text,'quota',b.quota::text,
   'reset_at',CASE WHEN b.period>0 THEN to_timestamp(b.since+((floor(extract(epoch FROM statement_timestamp()))::bigint-b.since)/b.period+1)*b.period) END,
   'expires_at',to_timestamp(b.expires),'enabled',b.enabled,'allowed',b.active,
   'over',b.quota>0 AND b.up::numeric+b.down>=b.quota,'report_at',to_timestamp(n.reported),
   'synced',coalesce(n.confirmed,false),'available',n.ready>0,
   'route',coalesce((SELECT p.spec->>'client' FROM routing_links l JOIN routing_plans p ON p.id=l.plan
    WHERE l.id=lid AND l.owner=b.name AND l.subscription=b.id AND l.kind='merged'
     AND p.grp=grp_name AND p.enabled AND p.revision=plan_rev AND NOT p.spec ? 'proxyGroups'
     AND p.spec->>'groupSubscription' IS NULL AND p.spec->>'client' IN ('mihomo','shadowrocket')
     AND NOT EXISTS(SELECT FROM jsonb_array_elements(p.spec->'sources') item WHERE NOT EXISTS(
       SELECT FROM routing_sources x WHERE x.id=(item->>'id')::bigint AND x.enabled AND NOT x.deleted
        AND NOT x.draft AND x.active<>'' AND x.grp IN ('*',grp_name)))),''))
 FROM balances b CROSS JOIN LATERAL (
   SELECT count(*) FILTER (WHERE enabled AND ready AND NOT revoked) ready,max(ack_at) reported,
     bool_and(kernel_running IS TRUE AND coalesce(ack_at,0)>extract(epoch FROM now())-180
       AND coalesce(credential_proofs->>sub::text,'')=encode(sha256(convert_to('hub-applied:'||sub||':'||b.credential,'UTF8')),'hex')) confirmed
   FROM nodes WHERE grp=grp_name AND NOT revoked AND enabled AND ready
 ) n WHERE b.id=sub AND b.name='svc-'||sid AND b.groups=ARRAY[grp_name] AND cardinality(b.nodes)=0
$$;

CREATE FUNCTION public.service_change(sid uuid,sub bigint,lid bigint,grp_name text,op text,plain_hash text,route_hash text)
 RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE owner_name text='svc-'||sid;
BEGIN
 IF op IN ('pause','restore') THEN
   IF session_user<>'hub_app' THEN RAISE EXCEPTION 'role' USING ERRCODE='42501'; END IF;
   UPDATE subscriptions SET enabled=op='restore',changed=floor(extract(epoch FROM clock_timestamp()))
    WHERE id=sub AND name=owner_name AND groups=ARRAY[grp_name] AND enabled=(op='pause')
     AND expires>extract(epoch FROM clock_timestamp());
 ELSIF op IN ('init','rotate','reset') THEN
   IF session_user<>'portal_runtime' OR plain_hash!~'^[a-f0-9]{64}$' OR route_hash!~'^[a-f0-9]{64}$'
    THEN RAISE EXCEPTION 'role' USING ERRCODE='42501'; END IF;
   UPDATE subscriptions SET token=plain_hash,
    credential=CASE WHEN op='reset' THEN gen_random_uuid()::text ELSE credential END,
    changed=CASE WHEN op='reset' THEN floor(extract(epoch FROM clock_timestamp())) ELSE changed END
    WHERE id=sub AND name=owner_name AND groups=ARRAY[grp_name] AND enabled AND expires>extract(epoch FROM clock_timestamp());
 ELSE RAISE EXCEPTION 'action' USING ERRCODE='22023'; END IF;
 IF NOT FOUND THEN RAISE EXCEPTION 'subscription changed' USING ERRCODE='P4003'; END IF;
 IF lid IS NOT NULL THEN
   UPDATE routing_links SET digest=coalesce(route_hash,digest),revision=revision+1,
      enabled=CASE WHEN op='pause' THEN false ELSE true END
    WHERE id=lid AND subscription=sub AND owner=owner_name AND kind='merged';
   IF NOT FOUND THEN RAISE EXCEPTION 'binding changed' USING ERRCODE='P4003'; END IF;
 END IF;
END $$;
REVOKE ALL ON FUNCTION public.service_usage(uuid,bigint,bigint,text,bigint),
 public.service_change(uuid,bigint,bigint,text,text,text,text) FROM PUBLIC;

CREATE OR REPLACE FUNCTION public.service_role(actor_name text,op text,global_scope boolean,allowed text[])
 RETURNS boolean LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT session_user='hub_app' AND EXISTS(
   SELECT FROM principals p JOIN roles r ON p.role=r.name WHERE p.name=actor_name AND p.enabled AND p.scope=''
    AND (cardinality(r.menus)=0 OR 'commerce.'||split_part(op,'.',1)=ANY(r.menus))
    AND ('admin'=ANY(r.permissions) OR
     ((NOT global_scope OR 'commerce.global'=ANY(r.permissions)) AND allowed<@r.groups
      AND 'commerce.'||split_part(op,'.',1)||'.read'=ANY(r.permissions)
      AND CASE WHEN op='customers.binding.detail' THEN r.permissions @> ARRAY['commerce.customers.services.read','subscriptions']
         AND (cardinality(r.menus)=0 OR 'subscriptions'=ANY(r.menus))
        ELSE 'commerce.'||op=ANY(r.permissions) END))
    FOR SHARE OF p,r)
$$;
REVOKE ALL ON FUNCTION public.service_role(text,text,boolean,text[]) FROM PUBLIC;
DO $$ BEGIN
 IF EXISTS(SELECT FROM pg_roles WHERE rolname='portal_owner') THEN
    GRANT EXECUTE ON FUNCTION public.service_usage(uuid,bigint,bigint,text,bigint),
      public.service_change(uuid,bigint,bigint,text,text,text,text),public.service_role(text,text,boolean,text[]) TO portal_owner;
 END IF;
END $$;
