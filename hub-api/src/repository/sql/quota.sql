INSERT INTO quota_events(subscription,period_start,reset_report,at,used)
SELECT b.id,CASE WHEN b.period=0 THEN b.since ELSE b.since+(($2-b.since)/b.period)*b.period END,
s.reset_report,$2,b.up+b.down FROM balances b JOIN subscriptions s USING(id)
WHERE b.id=ANY($1::bigint[]) AND b.quota>0 AND b.up+b.down>=b.quota
ON CONFLICT DO NOTHING
