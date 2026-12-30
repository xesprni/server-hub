\getenv password APP_KEY
SELECT 'CREATE ROLE hub_app LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname='hub_app') \gexec
ALTER ROLE hub_app PASSWORD :'password';
SELECT format('GRANT CONNECT ON DATABASE %I TO hub_app',current_database()) \gexec
-- Newly created tables are private until reviewed and granted by this migration step.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM PUBLIC,hub_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM PUBLIC,hub_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO hub_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO hub_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO hub_app;
REVOKE ALL ON _sqlx_migrations FROM hub_app;
REVOKE UPDATE,DELETE ON audit FROM hub_app;
