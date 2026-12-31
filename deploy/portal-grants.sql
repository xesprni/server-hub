\set ON_ERROR_STOP on
BEGIN;
REVOKE ALL ON ALL TABLES IN SCHEMA portal FROM PUBLIC,portal_runtime,hub_app,portal_settlement,portal_hook,hub_fulfill;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA portal FROM PUBLIC,portal_runtime,hub_app,portal_settlement,portal_hook,hub_fulfill;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA portal FROM PUBLIC,portal_runtime,hub_app,portal_settlement,portal_hook,hub_fulfill;
GRANT USAGE ON SCHEMA portal TO portal_runtime,hub_app;
GRANT SELECT ON portal.live_site,portal.live_catalog TO portal_runtime;
GRANT SELECT ON portal.customers,portal.sessions TO portal_runtime;
GRANT INSERT(id,email,password_phc,locale) ON portal.customers TO portal_runtime;
GRANT INSERT(id,customer_id,digest,device,expires_at,shop_proof) ON portal.sessions TO portal_runtime;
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
GRANT USAGE ON SCHEMA portal TO portal_hook,portal_settlement,hub_fulfill;
GRANT EXECUTE ON FUNCTION portal.shop_read(bytea,text,jsonb),portal.shop_write(bytea,text,jsonb,uuid) TO portal_runtime;
GRANT EXECUTE ON FUNCTION portal.hook_channel(uuid),portal.record_hook(uuid,text,text,text) TO portal_hook;
GRANT EXECUTE ON FUNCTION portal.claim_payment(text),portal.finish_payment(text,uuid,uuid,jsonb) TO portal_settlement;
GRANT EXECUTE ON FUNCTION portal.unmatched_transfers(integer) TO hub_app;
GRANT EXECUTE ON FUNCTION portal.shop_admin(text,jsonb,text,text[],boolean) TO hub_app;
GRANT EXECUTE ON FUNCTION portal.claim_delivery(),portal.deliver(uuid,uuid),portal.report_delivery_failure(uuid,uuid) TO hub_fulfill;
COMMIT;
