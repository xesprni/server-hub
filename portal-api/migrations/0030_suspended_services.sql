-- Never mirror customer flags into subscriptions. A hold may be lifted
-- without undoing an independent disable, cancellation, expiry or quota.
CREATE VIEW suspended_services WITH (security_barrier=true) AS
 SELECT s.subscription_id FROM customer_services s JOIN customers c ON c.id=s.customer_id
 WHERE NOT c.verified OR c.frozen OR NOT s.active OR s.paused OR s.expires_at<=statement_timestamp();
REVOKE ALL ON suspended_services FROM PUBLIC;
GRANT USAGE ON SCHEMA portal TO hub_owner;
GRANT SELECT ON suspended_services TO hub_owner;
