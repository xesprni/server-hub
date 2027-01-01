-- Restore grants for cross-owner bridges after the schema reset, including
-- installations where the migration that originally granted them is old.
REVOKE ALL ON SCHEMA portal FROM hub_owner;
REVOKE ALL ON ALL TABLES IN SCHEMA portal FROM hub_owner;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA portal FROM hub_owner;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA portal FROM hub_owner;
REVOKE ALL ON SCHEMA public FROM portal_owner;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM portal_owner;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM portal_owner;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM portal_owner;
GRANT USAGE ON SCHEMA portal TO hub_owner;
GRANT SELECT ON portal.suspended_services TO hub_owner;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM portal_runtime,portal_settlement,portal_hook,hub_fulfill;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM portal_runtime,portal_settlement,portal_hook,hub_fulfill;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM portal_runtime,portal_settlement,portal_hook,hub_fulfill;
