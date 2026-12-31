\set ON_ERROR_STOP on
BEGIN;
REVOKE ALL ON ALL TABLES IN SCHEMA portal FROM PUBLIC,portal_runtime,hub_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA portal FROM PUBLIC,portal_runtime,hub_app;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA portal FROM PUBLIC,portal_runtime,hub_app;
GRANT USAGE ON SCHEMA portal TO portal_runtime,hub_app;
GRANT SELECT ON portal.live_site,portal.live_catalog TO portal_runtime;
GRANT SELECT ON portal.customers,portal.sessions TO portal_runtime;
GRANT INSERT(id,email,password_phc,locale) ON portal.customers TO portal_runtime;
GRANT INSERT(id,customer_id,digest,device,expires_at) ON portal.sessions TO portal_runtime;
GRANT UPDATE (nickname,locale,timezone,password_phc,verified,revision,seed,enrolled,pending_until,last_step)
 ON portal.customers TO portal_runtime;
GRANT UPDATE (last_seen,revoked) ON portal.sessions TO portal_runtime;
GRANT SELECT,INSERT,DELETE ON portal.recovery_codes TO portal_runtime;
GRANT SELECT,INSERT,UPDATE,DELETE ON portal.challenges,portal.rate_limits TO portal_runtime;
GRANT SELECT,INSERT ON portal.security_events TO portal_runtime,hub_app;
GRANT SELECT,INSERT ON portal.brand_versions,portal.publications,portal.operations TO hub_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON portal.products,portal.plans,portal.skus TO hub_app;
GRANT SELECT,UPDATE(frozen,revision) ON portal.customer_directory TO hub_app;
GRANT SELECT,UPDATE(revoked) ON portal.session_control TO hub_app;
COMMIT;
