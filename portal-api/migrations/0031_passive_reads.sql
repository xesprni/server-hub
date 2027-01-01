-- Also cover any legacy process racing the earlier deployment.
UPDATE sessions SET revoked=true WHERE shop_proof IS NULL AND NOT revoked;
CREATE OR REPLACE FUNCTION shop_reader(proof bytea) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c uuid; sid uuid;
BEGIN
 SELECT u.id,s.id INTO c,sid FROM customers u JOIN sessions s ON s.customer_id=u.id
 WHERE s.shop_proof=sha256(proof) AND u.verified AND NOT u.frozen FOR SHARE OF u;
 IF current_setting('portal.passive', true) IS DISTINCT FROM 'on' THEN
 UPDATE sessions SET last_seen=clock_timestamp()
 WHERE id=sid AND NOT revoked AND expires_at>clock_timestamp()
   AND last_seen>clock_timestamp()-interval '30 minutes' AND last_seen<now()-interval '1 minute';
 END IF;
 PERFORM 1 FROM sessions WHERE id=sid AND customer_id=c AND shop_proof=sha256(proof)
   AND NOT revoked AND expires_at>clock_timestamp()
   AND last_seen>clock_timestamp()-interval '30 minutes' FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='P4002'; END IF;
 RETURN c;
END $$;
