\set ON_ERROR_STOP on
BEGIN;
GRANT USAGE ON SCHEMA public TO portal_owner,hub_fulfill;
ALTER FUNCTION public.service_usage(uuid,bigint,bigint,text,bigint) OWNER TO hub_owner;
ALTER FUNCTION public.service_change(uuid,bigint,bigint,text,text,text,text) OWNER TO hub_owner;
GRANT EXECUTE ON FUNCTION public.service_usage(uuid,bigint,bigint,text,bigint),
 public.service_change(uuid,bigint,bigint,text,text,text,text) TO portal_owner;
ALTER FUNCTION public.service_role(text,text,boolean,text[]) OWNER TO hub_owner;
SET LOCAL ROLE hub_owner;
-- All grant, download, delivery and node readers use this one projection.
-- The owner can see only the restricted subscription ids, no customer data.
CREATE OR REPLACE VIEW public.balances WITH (security_barrier=true) AS
 SELECT b.id,b.name,b.token,b.credential,b.enabled,b.expires,b.quota,b.period,b.since,
 b.nodes,CASE WHEN p.subscription_id IS NOT NULL AND b.name LIKE 'svc-%' THEN ARRAY[]::text[]
 ELSE b.groups END AS groups,b.changed,b.up,b.down,b.active AND h.subscription_id IS NULL AS active
 FROM public.billing_window b LEFT JOIN portal.suspended_services h ON h.subscription_id=b.id
 LEFT JOIN public.subscription_profiles p ON p.subscription_id=b.id;
-- Recheck review authority against the current principal without exposing
-- credentials, memberships or other Hub tables to the portal owner.
CREATE OR REPLACE FUNCTION public.commerce_authorized(actor_name text,op text) RETURNS boolean
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
 SELECT session_user='hub_app' AND EXISTS(
    SELECT FROM public.principals p JOIN public.roles r ON p.role=r.name
    WHERE p.name=actor_name AND p.enabled AND p.scope=''
     AND (cardinality(r.menus)=0 OR 'commerce.customers'=ANY(r.menus))
     AND ('admin'=ANY(r.permissions) OR r.permissions @> ARRAY['commerce.global','commerce.'||op,
        'commerce.'||split_part(op,'.',1)||'.read']) FOR SHARE OF p,r)
$$;
REVOKE ALL ON FUNCTION public.commerce_authorized(text,text) FROM PUBLIC,hub_app,hub_fulfill;
GRANT EXECUTE ON FUNCTION public.commerce_authorized(text,text) TO portal_owner;

REVOKE ALL ON FUNCTION public.service_role(text,text,boolean,text[]) FROM PUBLIC,hub_app,hub_fulfill;
GRANT EXECUTE ON FUNCTION public.service_role(text,text,boolean,text[]) TO portal_owner;

CREATE OR REPLACE FUNCTION public.supply_service(service_id uuid,offer jsonb,sub bigint,link bigint,
  deadline timestamptz,disable boolean,undo boolean) RETURNS jsonb
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,public,pg_temp AS $$
DECLARE grp_name text=offer->>'group_code'; plan bigint=(offer->>'routing_id')::bigint;
 roster_id bigint; spec_data jsonb; clock_s bigint=floor(extract(epoch FROM clock_timestamp())); expiry bigint=floor(extract(epoch FROM deadline));
 sid bigint=sub; lid bigint=link; service_name text='svc-'||service_id::text;
BEGIN
 IF session_user<>'hub_fulfill' THEN RAISE EXCEPTION 'private delivery only' USING ERRCODE='42501'; END IF;
 PERFORM pg_advisory_xact_lock(hashtext('routing:mutations'));
 IF NOT undo THEN
   IF sid IS NULL THEN
     SELECT id INTO roster_id FROM public.node_groups WHERE slug=grp_name FOR SHARE;
   END IF;
   PERFORM 1 FROM public.nodes n WHERE n.enabled AND NOT n.revoked AND n.ready AND
    CASE WHEN sid IS NOT NULL THEN EXISTS(
       SELECT FROM public.balances b WHERE b.id=sid AND (n.id=ANY(b.nodes) OR n.grp=ANY(b.groups)))
      WHEN roster_id IS NULL THEN n.grp=grp_name
      ELSE EXISTS(SELECT FROM public.node_group_roster m WHERE m.group_id=roster_id AND m.node_id=n.id)
    END ORDER BY n.id LIMIT 1 FOR SHARE;
   IF NOT FOUND THEN RAISE EXCEPTION 'no usable delivery group'; END IF;
   IF plan IS NOT NULL THEN
     SELECT spec INTO spec_data FROM public.routing_plans WHERE id=plan AND enabled AND grp=grp_name
        AND public.service_order_revision(sid,lid,plan,revision)=(offer->>'routing_revision')::bigint FOR SHARE;
     IF NOT FOUND OR spec_data->>'groupSubscription' IS NOT NULL OR spec_data ? 'proxyGroups' THEN
       RAISE EXCEPTION 'routing plan unavailable'; END IF;
     IF EXISTS(SELECT FROM jsonb_array_elements(spec_data->'sources') s WHERE NOT EXISTS(
       SELECT FROM public.routing_sources r WHERE r.id=(s->>'id')::bigint AND r.enabled
       AND NOT r.draft AND NOT r.deleted AND r.active<>'' AND r.grp IN (grp_name,'*'))) THEN
       RAISE EXCEPTION 'source unavailable'; END IF;
   END IF;
 END IF;
 IF sid IS NULL THEN
   INSERT INTO public.subscriptions(name,token,credential,enabled,expires,quota,period,since,nodes,groups,changed)
   VALUES(service_name,encode(sha256(uuid_send(gen_random_uuid())),'hex'),gen_random_uuid()::text,true,
    expiry,(offer->>'quota_gb')::bigint*1000000000,(offer->>'period_days')::bigint*86400,clock_s,
    ARRAY[]::bigint[],ARRAY[grp_name],clock_s) RETURNING id INTO sid;
   IF roster_id IS NOT NULL THEN
     INSERT INTO public.subscription_profiles(subscription_id,display_name,node_group_ids)
      VALUES(sid,'MtCloud · '||sid,ARRAY[roster_id]);
   END IF;
   IF plan IS NOT NULL THEN
     -- Reserve a real merged binding, with no usable download capability.
     -- Customer link issuance and rotation are separate, later operations.
     INSERT INTO public.routing_links(plan,owner,name,kind,subscription,path,digest,enabled,expires,revision)
     VALUES(plan,service_name,service_name,'merged',sid,CASE WHEN spec_data->>'client'='mihomo' THEN 'yaml' ELSE 'conf' END,
      encode(sha256(uuid_send(gen_random_uuid())),'hex'),false,expiry,1) RETURNING id INTO lid;
   END IF;
 ELSE
   UPDATE public.subscriptions SET expires=expiry,enabled=enabled AND NOT disable,changed=clock_s
   WHERE id=sid AND name=service_name AND groups=ARRAY[grp_name] AND (enabled OR undo);
   IF NOT FOUND THEN RAISE EXCEPTION 'unowned subscription'; END IF;
   IF plan IS NOT NULL THEN
     UPDATE public.routing_links SET expires=expiry,revision=revision+1,enabled=enabled AND NOT disable
      WHERE id=lid AND subscription=sid AND public.routing_links.plan=(offer->>'routing_id')::bigint AND owner=service_name;
     IF NOT FOUND THEN RAISE EXCEPTION 'unowned routing binding'; END IF;
   END IF;
 END IF;
 INSERT INTO public.audit(actor,action,target,result,request_id)
 VALUES('fulfillment',CASE WHEN undo THEN 'commerce.reversal' ELSE 'commerce.delivered' END,service_id::text,200,gen_random_uuid()::text);
 RETURN jsonb_build_object('subscription',sid,'route',lid);
END $$;
REVOKE ALL ON FUNCTION public.supply_service(uuid,jsonb,bigint,bigint,timestamptz,boolean,boolean) FROM PUBLIC,hub_app,hub_fulfill;
GRANT EXECUTE ON FUNCTION public.supply_service(uuid,jsonb,bigint,bigint,timestamptz,boolean,boolean) TO portal_owner;

RESET ROLE;
-- A managed subscription cannot be repurposed by the legacy operator API.
SET LOCAL ROLE portal_owner;
CREATE OR REPLACE FUNCTION portal.protect_mapping() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER
 SET search_path=pg_catalog,portal,pg_temp AS $$
BEGIN
 IF current_user='hub_app' THEN
 IF portal.managed_resource(TG_TABLE_NAME,OLD.id)
 THEN RAISE EXCEPTION 'managed resource' USING ERRCODE='42501'; END IF;
 END IF;
 IF TG_OP='DELETE' THEN RETURN OLD; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION portal.protect_mapping() FROM PUBLIC;
RESET ROLE;
CREATE OR REPLACE TRIGGER protected_service BEFORE UPDATE OR DELETE ON public.subscriptions
 FOR EACH ROW EXECUTE FUNCTION portal.protect_mapping();
CREATE OR REPLACE TRIGGER protected_link BEFORE UPDATE OR DELETE ON public.routing_links
 FOR EACH ROW EXECUTE FUNCTION portal.protect_mapping();
COMMIT;
