DO $$
DECLARE obj record; signature text; routine oid;
BEGIN
 EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC,hub_app,portal_runtime,portal_settlement,
    portal_hook,hub_fulfill,hub_migrator,portal_migrator',current_database());
 EXECUTE format('GRANT CONNECT ON DATABASE %I TO hub_app,portal_runtime,portal_settlement,
    portal_hook,hub_fulfill,hub_migrator,portal_migrator',current_database());
 -- Only transfer the legacy Hub's own tables, views and SQLx ledger.
 FOR obj IN SELECT c.relname,c.relkind FROM pg_class c
   WHERE relnamespace=to_regnamespace('public') AND relkind IN ('r','v')
    AND relowner=current_user::regrole AND NOT EXISTS
    (SELECT FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
    AND relname=ANY(string_to_array(current_setting('bootstrap.relations'),','))
 LOOP
   EXECUTE format('ALTER %s public.%I OWNER TO hub_owner',
     CASE WHEN obj.relkind='v' THEN 'VIEW' ELSE 'TABLE' END,obj.relname);
 END LOOP;
 -- Standalone Hub 0022 could run as the administrator. 0023 replaces
 -- service_usage, so hand off its exact signature before that migration.
 FOREACH signature IN ARRAY ARRAY[
    'public.service_usage(uuid,bigint,bigint,text,bigint)',
    'public.service_change(uuid,bigint,bigint,text,text,text,text)',
    'public.service_role(text,text,boolean,text[])'
 ] LOOP
   routine := to_regprocedure(signature);
   IF routine IS NULL THEN CONTINUE; END IF;
   IF EXISTS (SELECT FROM pg_depend WHERE classid='pg_proc'::regclass AND objid=routine AND deptype='e')
      OR EXISTS (SELECT FROM pg_proc WHERE oid=routine AND proowner NOT IN
                  (current_user::regrole,'hub_owner'::regrole))
   THEN RAISE EXCEPTION 'unexpected legacy function ownership'; END IF;
   IF EXISTS (SELECT FROM pg_proc WHERE oid=routine AND proowner=current_user::regrole) THEN
     EXECUTE format('ALTER FUNCTION %s OWNER TO hub_owner',signature);
   END IF;
 END LOOP;
END $$;
CREATE SCHEMA IF NOT EXISTS public AUTHORIZATION hub_owner;
ALTER SCHEMA public OWNER TO hub_owner;
CREATE SCHEMA IF NOT EXISTS portal AUTHORIZATION portal_owner;
CREATE SCHEMA IF NOT EXISTS hub_bootstrap;
REVOKE ALL ON SCHEMA public,portal,hub_bootstrap
 FROM PUBLIC,hub_app,portal_runtime,portal_settlement,portal_hook,hub_fulfill,hub_migrator,portal_migrator;
REVOKE ALL ON ALL TABLES IN SCHEMA public,portal,hub_bootstrap FROM hub_migrator,portal_migrator;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public,portal,hub_bootstrap FROM hub_migrator,portal_migrator;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public,portal,hub_bootstrap FROM hub_migrator,portal_migrator;
-- Global REVOKE removes PostgreSQL's default PUBLIC EXECUTE. Schema-specific
-- revocation also removes any legacy grants on future objects.
DO $$
DECLARE scope text; kind text;
BEGIN
 FOREACH scope IN ARRAY ARRAY['',' IN SCHEMA public,portal'] LOOP
   FOREACH kind IN ARRAY ARRAY['TABLES','SEQUENCES','FUNCTIONS'] LOOP
     EXECUTE format('ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner%s REVOKE ALL ON %s
       FROM PUBLIC,hub_app,portal_runtime,portal_settlement,portal_hook,hub_fulfill,hub_migrator,portal_migrator',scope,kind);
   END LOOP;
 END LOOP;
END $$;
