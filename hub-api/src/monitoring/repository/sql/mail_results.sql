UPDATE incidents i SET delivered=b.sent,retry_at=b.retry_at
FROM jsonb_to_recordset($1::jsonb) AS b(id text,attempt int,sent bigint,retry_at bigint)
WHERE i.id=b.id AND i.mail_attempts=b.attempt AND i.delivered IS NULL
