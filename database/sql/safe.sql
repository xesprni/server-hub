WITH managed(name,owner) AS (
 VALUES ('hub_owner',NULL),('portal_owner',NULL),
 ('hub_migrator','hub_owner'),('portal_migrator','portal_owner'),
 ('hub_app',NULL),('hub_fulfill',NULL),('portal_runtime',NULL),('portal_hook',NULL),('portal_settlement',NULL)
)
SELECT NOT EXISTS (
 SELECT FROM managed m LEFT JOIN pg_roles r ON r.rolname=m.name
 WHERE r.oid IS NULL OR rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication
 OR CASE
    WHEN m.name IN ('hub_owner','portal_owner') THEN rolcanlogin
    WHEN m.owner IS NOT NULL THEN NOT EXISTS (
         SELECT FROM pg_auth_members WHERE member=r.oid AND roleid=m.owner::regrole
         AND set_option AND NOT inherit_option AND NOT admin_option)
    ELSE NOT rolcanlogin OR rolinherit
      OR EXISTS (SELECT FROM pg_class WHERE relowner=r.oid)
      OR EXISTS (SELECT FROM pg_proc WHERE proowner=r.oid)
      OR has_database_privilege(r.oid,current_database(),'CREATE,TEMP')
      OR NOT has_database_privilege(r.oid,current_database(),'CONNECT')
      OR EXISTS (SELECT FROM pg_namespace WHERE has_schema_privilege(r.oid,oid,'CREATE'))
    END
 OR EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid
      AND (m.owner IS NULL OR roleid<>m.owner::regrole OR admin_option OR inherit_option))
)
AND NOT EXISTS (
 SELECT FROM pg_namespace n JOIN pg_roles r ON r.oid=n.nspowner
 WHERE (nspname='public' AND rolname<>'hub_owner') OR (nspname='portal' AND rolname<>'portal_owner')
)
