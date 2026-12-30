CREATE VIEW balances AS
SELECT s.*, coalesce(u.up,0)::bigint AS up, coalesce(u.down,0)::bigint AS down,
s.enabled AND (s.expires=0 OR s.expires>extract(epoch from now())) AND
(s.quota=0 OR coalesce(u.up,0)+coalesce(u.down,0)<s.quota) AS active
FROM subscriptions s LEFT JOIN LATERAL (
SELECT sum(up) up,sum(down) down FROM usage JOIN reports ON reports.id=usage.report
WHERE subscription=s.id AND at>=CASE WHEN s.period=0 THEN s.since ELSE
s.since+((floor(extract(epoch from now()))::bigint-s.since)/s.period)*s.period END
) u ON true;
CREATE VIEW entitlements AS SELECT b.id AS subscription,n.id AS node,b.credential
FROM balances b JOIN nodes n ON n.id=ANY(b.nodes) OR n.grp=ANY(b.groups)
WHERE b.active AND n.enabled AND n.ready;
