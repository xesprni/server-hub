\set ON_ERROR_STOP on
\getenv password APP_KEY
BEGIN;
SELECT 'CREATE ROLE hub_app LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='hub_app') \gexec
ALTER ROLE hub_app LOGIN NOINHERIT PASSWORD :'password';
ALTER ROLE hub_app SET search_path = pg_catalog,public,pg_temp;
SELECT format('GRANT CONNECT ON DATABASE %I TO hub_app',current_database()) \gexec
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC,hub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC,hub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
-- Embedded Hub privileges
REVOKE ALL ON SCHEMA public FROM PUBLIC,hub_app;
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC,hub_app;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM PUBLIC,hub_app;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM PUBLIC,hub_app;
GRANT USAGE ON SCHEMA public TO hub_app;
GRANT EXECUTE ON FUNCTION public.service_order_revision(bigint,bigint,bigint,bigint) TO hub_app;
GRANT SELECT ON public.node_group_roster TO hub_app;
GRANT SELECT,INSERT ON public.routing_revisions TO hub_app;
GRANT SELECT,INSERT,UPDATE ON public.subscription_profiles TO hub_app;
GRANT SELECT,INSERT ON public.subscription_resyncs TO hub_app;
GRANT UPDATE(requested_at) ON public.subscription_resyncs TO hub_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.node_groups,public.node_group_members,public.routing_drafts TO hub_app;
GRANT USAGE ON SEQUENCE public.node_groups_id_seq TO hub_app;
GRANT SELECT ON public.balances,public.entitlements TO hub_app;
GRANT SELECT,INSERT ON public.audit,public.resets,public.quota_events,public.routing_history,
 public.reports,public.usage,public.routing_versions,public.routing_files TO hub_app;
GRANT SELECT,INSERT,UPDATE ON public.roles,public.principals,public.policies,public.artifacts,
 public.releases,public.machines,public.nodes,public.subscriptions,public.hosts,public.instances,
 public.monitor_settings,public.routing_sources,public.routing_plans,public.routing_links,
 public.tasks,public.incidents,public.transfer_steps,public.upgrades TO hub_app;
GRANT SELECT,INSERT,UPDATE,DELETE ON public.sessions,public.locks,public.metric_1h,
 public.archive_cursors,public.file_transfers,public.command_keys,public.live_events,
 public.display_grants TO hub_app;
GRANT USAGE ON SEQUENCE public.audit_id_seq,public.artifacts_id_seq,public.releases_id_seq,
 public.tasks_id_seq,public.machines_id_seq,public.nodes_id_seq,public.subscriptions_id_seq,
 public.reports_id_seq,public.resets_id_seq,public.upgrades_id_seq,public.live_events_id_seq,
 public.routing_sources_id_seq,public.routing_history_id_seq,public.routing_plans_id_seq,
 public.routing_links_id_seq TO hub_app;
GRANT UPDATE(status,sha,details) ON public.routing_history TO hub_app;
COMMIT;
