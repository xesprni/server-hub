INSERT INTO portal.rate_limits AS r (bucket,reset_at,hits)
VALUES($1, now()+make_interval(secs=>$2::bigint), 1)
ON CONFLICT(bucket) DO UPDATE SET
 reset_at=CASE WHEN r.reset_at<=now() THEN excluded.reset_at ELSE r.reset_at END,
 hits=CASE WHEN r.reset_at<=now() THEN 1 ELSE least(r.hits+1,1000000) END
RETURNING hits
