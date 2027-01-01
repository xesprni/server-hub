\set ON_ERROR_STOP on
\getenv settlement SETTLEMENT_KEY
\getenv hook HOOK_KEY
\getenv fulfillment FULFILL_KEY
BEGIN;
SET LOCAL search_path=pg_catalog;
SELECT format('CREATE ROLE %I LOGIN NOINHERIT',name)
 FROM (VALUES ('portal_settlement'),('portal_hook'),('hub_fulfill')) roles(name)
 WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname=name) \gexec
DO $$
BEGIN
 IF EXISTS (SELECT FROM pg_roles r WHERE rolname IN ('portal_settlement','portal_hook','hub_fulfill')
  AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication OR
     EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid))) THEN RAISE EXCEPTION 'unsafe worker role'; END IF;
END $$;
ALTER ROLE portal_settlement LOGIN NOINHERIT PASSWORD :'settlement';
ALTER ROLE portal_hook LOGIN NOINHERIT PASSWORD :'hook';
ALTER ROLE hub_fulfill LOGIN NOINHERIT PASSWORD :'fulfillment';
ALTER ROLE portal_settlement SET search_path=pg_catalog,portal,pg_temp;
ALTER ROLE portal_hook SET search_path=pg_catalog,portal,pg_temp;
ALTER ROLE hub_fulfill SET search_path=pg_catalog,public,pg_temp;
ALTER ROLE portal_settlement SET timezone='UTC';
ALTER ROLE portal_hook SET timezone='UTC';
ALTER ROLE hub_fulfill SET timezone='UTC';
SELECT format('REVOKE ALL ON DATABASE %I FROM portal_settlement,portal_hook,hub_fulfill',current_database()) \gexec
SELECT format('GRANT CONNECT ON DATABASE %I TO portal_settlement,portal_hook,hub_fulfill',current_database()) \gexec
REVOKE ALL ON SCHEMA public,portal FROM portal_settlement,portal_hook,hub_fulfill;
REVOKE ALL ON ALL TABLES IN SCHEMA public,portal FROM portal_settlement,portal_hook,hub_fulfill;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public,portal FROM portal_settlement,portal_hook,hub_fulfill;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public,portal FROM portal_settlement,portal_hook,hub_fulfill;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner REVOKE ALL ON TABLES FROM portal_settlement,portal_hook,hub_fulfill;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner REVOKE ALL ON SEQUENCES FROM portal_settlement,portal_hook,hub_fulfill;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner,portal_owner REVOKE ALL ON FUNCTIONS FROM PUBLIC,portal_settlement,portal_hook,hub_fulfill;
COMMIT;
