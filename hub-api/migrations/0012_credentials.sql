-- Machines created before ownership was recorded remain administrator-only.
ALTER TABLE machines ADD COLUMN owner text REFERENCES principals, ADD COLUMN grp text,
 ADD COLUMN revoked boolean NOT NULL DEFAULT false, ADD COLUMN generation bigint NOT NULL DEFAULT 1;
ALTER TABLE nodes ADD COLUMN revoked boolean NOT NULL DEFAULT false, ADD COLUMN generation bigint NOT NULL DEFAULT 1;
CREATE INDEX machine_scope ON machines(owner,grp);
CREATE INDEX node_group ON nodes(grp,id);
ALTER TABLE reports ADD COLUMN billed_at bigint;
CREATE INDEX reports_received ON reports(received);
-- Keep source timestamps for history. Use a single DB time for the active half-open billing window.
CREATE OR REPLACE VIEW balances AS
WITH clock AS MATERIALIZED (SELECT floor(extract(epoch from statement_timestamp()))::bigint AS t)
SELECT s.id,s.name,s.token,s.credential,s.enabled,s.expires,s.quota,s.period,s.since,s.nodes,s.groups,s.changed,
least(coalesce(u.up,0),9223372036854775807)::bigint AS up,least(coalesce(u.down,0),9223372036854775807)::bigint AS down,
s.enabled AND (s.expires=0 OR s.expires>clock.t) AND
(s.quota=0 OR coalesce(u.up,0)+coalesce(u.down,0)<s.quota) AS active
FROM subscriptions s CROSS JOIN clock
CROSS JOIN LATERAL (SELECT CASE WHEN s.period=0 THEN s.since ELSE s.since+((clock.t-s.since)/s.period)*s.period END AS first) w
LEFT JOIN LATERAL (
 SELECT sum(up) up,sum(down) down FROM usage JOIN reports ON reports.id=usage.report
 WHERE subscription=s.id AND report>s.reset_report AND coalesce(billed_at,at)>=w.first
 AND (s.period=0 OR coalesce(billed_at,at)::numeric<w.first::numeric+s.period)
) u ON true;
CREATE OR REPLACE VIEW entitlements AS SELECT b.id AS subscription,n.id AS node,b.credential
FROM balances b JOIN nodes n ON n.id=ANY(b.nodes) OR n.grp=ANY(b.groups)
WHERE b.active AND n.enabled AND NOT n.revoked AND n.ready;
