ALTER TABLE subscriptions ADD COLUMN reset_report bigint NOT NULL DEFAULT 0;
CREATE OR REPLACE VIEW balances AS
SELECT s.id,s.name,s.token,s.credential,s.enabled,s.expires,s.quota,s.period,s.since,s.nodes,s.groups,s.changed,
coalesce(u.up,0)::bigint AS up, coalesce(u.down,0)::bigint AS down,
s.enabled AND (s.expires=0 OR s.expires>extract(epoch from now())) AND
(s.quota=0 OR coalesce(u.up,0)+coalesce(u.down,0)<s.quota) AS active
FROM subscriptions s LEFT JOIN LATERAL (
SELECT sum(up) up,sum(down) down FROM usage JOIN reports ON reports.id=usage.report
WHERE subscription=s.id AND report>s.reset_report AND at>=CASE WHEN s.period=0 THEN s.since ELSE
s.since+((floor(extract(epoch from now()))::bigint-s.since)/s.period)*s.period END
) u ON true;
CREATE INDEX history_time ON reports(at);
CREATE INDEX audit_by_actor ON audit(actor,id);
