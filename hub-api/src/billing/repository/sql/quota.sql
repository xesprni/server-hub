-- Capture exactly the same half-open period as the accepted report (including after lock waits).
WITH windows AS (
 SELECT id,quota,reset_report,period,
 CASE WHEN period=0 THEN since ELSE since+(($2::bigint-since)/period)*period END AS first
 FROM subscriptions WHERE id=ANY($1::bigint[]) AND quota>0
), totals AS (
 SELECT w.id,w.first,w.reset_report,w.quota,sum(u.up::numeric+u.down) AS used
 FROM windows w JOIN usage u ON u.subscription=w.id AND u.report>w.reset_report
 JOIN reports r ON u.report=r.id
 WHERE coalesce(r.billed_at,r.at)>=w.first AND (w.period=0 OR coalesce(r.billed_at,r.at)::numeric<w.first::numeric+w.period)
 GROUP BY w.id,w.first,w.reset_report,w.quota
)
INSERT INTO quota_events(subscription,period_start,reset_report,at,used)
SELECT id,first,reset_report,$2,used FROM totals WHERE used>=quota ON CONFLICT DO NOTHING
