-- Serialize checkout commands for the same customer without conflicting with
-- the foreign key checks in a concurrent verified payment or Wise approval.
CREATE OR REPLACE FUNCTION shop_actor(proof bytea) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c uuid;
BEGIN
 SELECT u.id INTO c FROM customers u JOIN sessions s ON s.customer_id=u.id
 WHERE s.shop_proof=sha256(proof) AND NOT s.revoked AND s.expires_at>clock_timestamp()
 AND s.last_seen>clock_timestamp()-interval '30 minutes' AND u.verified AND NOT u.frozen
 FOR NO KEY UPDATE OF u FOR SHARE OF s;
 IF c IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='P4002'; END IF;
 UPDATE sessions SET last_seen=clock_timestamp() WHERE shop_proof=sha256(proof) AND last_seen<now()-interval '1 minute';
 RETURN c;
END $$;
