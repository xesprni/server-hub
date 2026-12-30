UPDATE incidents SET mail_attempts=mail_attempts+1,retry_at=$1+90 WHERE id IN (
 SELECT id FROM incidents WHERE delivered IS NULL AND retry_at<=$1
 AND data->'channels' ? 'smtp' AND data->>'muted'='false'
 ORDER BY (data->>'at')::bigint LIMIT 10 FOR UPDATE SKIP LOCKED
) RETURNING id,data,mail_attempts
