-- Run by the cluster administrator in the dedicated Hub database, before either migrator.
\set ON_ERROR_STOP on
\getenv hm HUB_MIGRATION_KEY
\getenv pm PORTAL_MIGRATION_KEY
\getenv pr PORTAL_APP_KEY
BEGIN;
SET LOCAL search_path = pg_catalog;
SELECT format('CREATE ROLE %I NOLOGIN',name) FROM (VALUES ('hub_owner'),('portal_owner'),
 ('hub_migrator'),('portal_migrator'),('portal_runtime'),('hub_app')) roles(name)
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname=name) \gexec
DO $$
BEGIN
 IF EXISTS (SELECT FROM pg_roles r WHERE rolname IN
    ('hub_owner','portal_owner','hub_migrator','portal_migrator','portal_runtime','hub_app')
    AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication
      OR (rolname LIKE '%_owner' AND rolcanlogin)
      OR EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid AND
        NOT (rolname='hub_migrator' AND roleid='hub_owner'::regrole
         OR rolname='portal_migrator' AND roleid='portal_owner'::regrole)))) THEN
    RAISE EXCEPTION 'unsafe existing role or membership';
 END IF;
END $$;
ALTER ROLE hub_migrator LOGIN NOINHERIT PASSWORD :'hm';
ALTER ROLE portal_migrator LOGIN NOINHERIT PASSWORD :'pm';
ALTER ROLE portal_runtime LOGIN NOINHERIT PASSWORD :'pr';
GRANT hub_owner TO hub_migrator WITH INHERIT FALSE;
GRANT portal_owner TO portal_migrator WITH INHERIT FALSE;
SELECT format('REVOKE ALL ON DATABASE %I FROM PUBLIC, portal_runtime, hub_app',current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO hub_migrator, portal_migrator, portal_runtime, hub_app',current_database()) \gexec
ALTER SCHEMA public OWNER TO hub_owner;
CREATE SCHEMA IF NOT EXISTS portal AUTHORIZATION portal_owner;
REVOKE ALL ON SCHEMA portal,public FROM PUBLIC, portal_runtime,hub_app;
REVOKE ALL ON ALL TABLES IN SCHEMA portal,public FROM PUBLIC,portal_runtime,hub_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA portal,public FROM PUBLIC,portal_runtime,hub_app;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA portal,public FROM PUBLIC,portal_runtime,hub_app;
-- Upgrade the legacy Hub tables and SQLx ledger, never extension objects.
SELECT format('ALTER %s public.%I OWNER TO hub_owner',
 CASE WHEN relkind='v' THEN 'VIEW' ELSE 'TABLE' END,relname)
 FROM pg_class c WHERE relnamespace='public'::regnamespace AND relkind IN ('r','v')
 AND relowner=current_user::regrole AND NOT EXISTS
 (SELECT FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
 AND relname IN ('_sqlx_migrations','roles','principals','sessions','audit','hosts','instances',
 'policies','artifacts','releases','locks','tasks','machines','nodes','subscriptions','reports',
 'usage','resets','metric_1h','archive_cursors','incidents','quota_events','file_transfers',
 'transfer_steps','upgrades','monitor_settings','command_keys','live_events','display_grants',
 'routing_sources','routing_versions','routing_files','routing_history','routing_plans',
 'routing_links','billing_window','balances','entitlements') \gexec
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner REVOKE ALL ON FUNCTIONS FROM PUBLIC,portal_runtime,hub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner REVOKE ALL ON TABLES FROM PUBLIC,portal_runtime,hub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner REVOKE ALL ON SEQUENCES FROM PUBLIC,portal_runtime,hub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner IN SCHEMA public,portal REVOKE ALL ON TABLES FROM PUBLIC,portal_runtime,hub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner IN SCHEMA public,portal REVOKE ALL ON SEQUENCES FROM PUBLIC,portal_runtime,hub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner IN SCHEMA public,portal REVOKE ALL ON FUNCTIONS FROM PUBLIC,portal_runtime,hub_app;
ALTER ROLE portal_runtime SET search_path = pg_catalog,portal,pg_temp;
ALTER ROLE hub_migrator SET search_path = public;
ALTER ROLE portal_migrator SET search_path = portal;
COMMIT;
