-- These historical identities are referenced by migrations and session_user checks.
-- Fresh installs need no login-capable migrator or migration passwords.
DO $$
DECLARE name text;
BEGIN
 FOREACH name IN ARRAY ARRAY['hub_owner','portal_owner','hub_migrator','portal_migrator'] LOOP
   IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname=name) THEN
     EXECUTE format('CREATE ROLE %I NOLOGIN NOINHERIT',name);
   END IF;
 END LOOP;
 IF EXISTS (SELECT FROM pg_roles r WHERE rolname IN
     ('hub_owner','portal_owner','hub_migrator','portal_migrator','hub_app','portal_runtime',
      'portal_hook','portal_settlement','hub_fulfill') AND
     (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication
      OR (rolname IN ('hub_owner','portal_owner') AND rolcanlogin)
      OR EXISTS (SELECT FROM pg_auth_members m WHERE member=r.oid AND NOT
         (NOT m.admin_option AND NOT m.inherit_option AND
          ((rolname='hub_migrator' AND roleid='hub_owner'::regrole)
          OR (rolname='portal_migrator' AND roleid='portal_owner'::regrole))))))
 THEN RAISE EXCEPTION 'unsafe role or membership'; END IF;
END $$;
GRANT hub_owner TO hub_migrator WITH INHERIT FALSE;
GRANT portal_owner TO portal_migrator WITH INHERIT FALSE;
