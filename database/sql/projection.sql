-- A read-only projection, never direct ledger access. There are no privileged
-- user-defined functions on the runtime verification path.
CREATE OR REPLACE VIEW hub_bootstrap.history WITH (security_barrier=true) AS
 SELECT 'public'::text AS chain,version,success,checksum FROM public._sqlx_migrations
 WHERE EXISTS (SELECT FROM public.principals p JOIN public.roles r ON p.role=r.name WHERE p.name='admin')
 UNION ALL
 SELECT 'portal',version,success,checksum FROM portal._sqlx_migrations;
CREATE TABLE IF NOT EXISTS hub_bootstrap.state (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 policy text NOT NULL, catalog text NOT NULL, hub_count bigint NOT NULL, portal_count bigint NOT NULL
);
-- This private decision survives updates to the ACL and migration ledgers.
CREATE TABLE IF NOT EXISTS hub_bootstrap.routing_seed (
 singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
 decision text NOT NULL CHECK (decision IN ('installed','preserved')),
 revision text NOT NULL, decided_at timestamptz NOT NULL DEFAULT now()
);
REVOKE ALL ON ALL TABLES IN SCHEMA hub_bootstrap FROM PUBLIC,hub_app,portal_runtime,
 portal_settlement,portal_hook,hub_fulfill;
GRANT USAGE ON SCHEMA hub_bootstrap TO hub_app,portal_runtime,portal_settlement,portal_hook,hub_fulfill;
GRANT SELECT ON hub_bootstrap.history,hub_bootstrap.state
 TO hub_app,portal_runtime,portal_settlement,portal_hook,hub_fulfill;
