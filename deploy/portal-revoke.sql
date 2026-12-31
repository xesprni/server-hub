-- Run only in the dedicated database, after stopping the Portal and disabling commerce.
\set ON_ERROR_STOP on
BEGIN;
REVOKE ALL ON SCHEMA portal FROM portal_runtime,hub_app,portal_hook,portal_settlement,hub_fulfill;
REVOKE ALL ON ALL TABLES IN SCHEMA portal FROM portal_runtime,hub_app,portal_hook,portal_settlement,hub_fulfill;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA portal FROM portal_runtime,hub_app,portal_hook,portal_settlement,hub_fulfill;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA portal FROM portal_runtime,hub_app,portal_hook,portal_settlement,hub_fulfill;
UPDATE portal.sessions SET revoked=true WHERE NOT revoked;
SELECT format('REVOKE CONNECT ON DATABASE %I FROM portal_runtime,portal_hook,portal_settlement,hub_fulfill',current_database()) \gexec
COMMIT;
