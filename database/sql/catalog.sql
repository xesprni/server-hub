-- Compare live privileges and object structure with the locked, post-grant
-- baseline. Catalog names and sorted ACLs are stable across dump/restore.
WITH namespaces AS (
 SELECT oid,nspname,nspowner,nspacl FROM pg_namespace
 WHERE nspname IN ('public','portal','hub_bootstrap')
), relations AS (
 SELECT c.*,n.nspname FROM pg_class c JOIN namespaces n ON c.relnamespace=n.oid
 WHERE relkind IN ('r','v','S','p','m','f') AND (
    nspname='hub_bootstrap' OR relowner IN ('hub_owner'::regrole,'portal_owner'::regrole)
    OR EXISTS (SELECT FROM aclexplode(relacl) a WHERE a.grantee=0 OR a.grantee IN
       (SELECT oid FROM pg_roles WHERE rolname IN ('hub_app','portal_runtime','portal_settlement','portal_hook','hub_fulfill')))
 ) AND NOT EXISTS (
    SELECT FROM pg_depend d WHERE d.classid='pg_class'::regclass AND d.objid=c.oid AND d.deptype='e')
), items(item) AS (
 SELECT jsonb_build_array('database',datdba::regrole,ARRAY(SELECT unnest(datacl)::text ORDER BY 1))
 FROM pg_database WHERE datname=current_database()
 UNION ALL
 SELECT jsonb_build_array('schema',nspname,nspowner::regrole,ARRAY(SELECT unnest(nspacl)::text ORDER BY 1))
 FROM namespaces
 UNION ALL
 SELECT jsonb_build_array('relation',nspname,relname,relkind,relowner::regrole,relrowsecurity,reloptions,
   ARRAY(SELECT unnest(relacl)::text ORDER BY 1))
 FROM relations
 UNION ALL
 SELECT jsonb_build_array('column',nspname,relname,attname,format_type(atttypid,atttypmod),attnotnull,
   ARRAY(SELECT unnest(attacl)::text ORDER BY 1))
 FROM pg_attribute a JOIN relations c ON a.attrelid=c.oid WHERE attnum>0 AND NOT attisdropped
 UNION ALL
 SELECT jsonb_build_array('routine',n.nspname,proname,oidvectortypes(proargtypes),p.proowner::regrole,
   prosecdef,proconfig,ARRAY(SELECT unnest(proacl)::text ORDER BY 1))
 FROM pg_proc p JOIN namespaces n ON p.pronamespace=n.oid WHERE NOT EXISTS (
    SELECT FROM pg_depend d WHERE d.classid='pg_proc'::regclass AND d.objid=p.oid AND d.deptype='e')
 UNION ALL
 SELECT jsonb_build_array('trigger',nspname,relname,tgname,tgenabled,tgfoid::regprocedure)
 FROM pg_trigger t JOIN relations c ON t.tgrelid=c.oid WHERE NOT tgisinternal
 UNION ALL
 SELECT jsonb_build_array('defaults',defaclrole::regrole,defaclnamespace::regnamespace,defaclobjtype,
   ARRAY(SELECT unnest(defaclacl)::text ORDER BY 1))
 FROM pg_default_acl WHERE defaclrole IN ('hub_owner'::regrole,'portal_owner'::regrole)
)
SELECT encode(sha256(convert_to(string_agg(item::text,E'\n' ORDER BY item::text COLLATE "C"),'UTF8')),'hex')
FROM items
