-- Inputs are transaction-local bound parameters. No password in query text.
DO $$
DECLARE
 name text := current_setting('bootstrap.login');
 credential text := current_setting('bootstrap.credential');
BEGIN
 IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname=name) THEN
   EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT',name);
 END IF;
 IF EXISTS (SELECT FROM pg_authid WHERE rolname=name AND (NOT rolcanlogin OR rolpassword IS NULL)) THEN
   IF credential='' THEN RAISE EXCEPTION 'missing initial password'; END IF;
   BEGIN
     EXECUTE format('ALTER ROLE %I LOGIN NOINHERIT PASSWORD %L',name,credential);
   EXCEPTION WHEN OTHERS THEN
     RAISE EXCEPTION 'cannot initialize login';
   END;
 ELSE
   EXECUTE format('ALTER ROLE %I NOINHERIT',name);
 END IF;
 EXECUTE format('ALTER ROLE %I SET search_path=pg_catalog,%I,pg_temp',name,
   CASE WHEN name IN ('hub_app','hub_fulfill') THEN 'public' ELSE 'portal' END);
 IF name IN ('hub_fulfill','portal_hook','portal_settlement') THEN
   EXECUTE format('ALTER ROLE %I SET timezone=%L',name,'UTC');
 END IF;
END $$;
