CREATE FUNCTION immutable_financial_record() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 RAISE EXCEPTION 'immutable record' USING ERRCODE='42501';
END $$;
CREATE TRIGGER preserve_ledger BEFORE UPDATE OR DELETE ON wallet_ledger FOR EACH ROW EXECUTE FUNCTION immutable_financial_record();
CREATE TRIGGER preserve_receipts BEFORE UPDATE OR DELETE ON receipts FOR EACH ROW EXECUTE FUNCTION immutable_financial_record();
CREATE TRIGGER preserve_orders BEFORE DELETE ON orders FOR EACH ROW EXECUTE FUNCTION immutable_financial_record();
CREATE TRIGGER preserve_items BEFORE UPDATE OR DELETE ON order_items FOR EACH ROW EXECUTE FUNCTION immutable_financial_record();
CREATE TRIGGER preserve_events BEFORE UPDATE OR DELETE ON shop_events FOR EACH ROW EXECUTE FUNCTION immutable_financial_record();

CREATE FUNCTION cents(s text) RETURNS bigint LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
 IF s IS NULL OR s !~ '^(0|[1-9][0-9]{0,14})$' THEN RAISE EXCEPTION 'invalid cents' USING ERRCODE='22023'; END IF;
 RETURN s::bigint;
END $$;

CREATE FUNCTION wallet_lock(c uuid) RETURNS wallet_accounts LANGUAGE plpgsql AS $$
DECLARE a wallet_accounts;
BEGIN
 INSERT INTO wallet_accounts(customer_id) VALUES(c) ON CONFLICT DO NOTHING;
 SELECT * INTO STRICT a FROM wallet_accounts WHERE customer_id=c FOR UPDATE;
 RETURN a;
END $$;

-- Private primitive. No LOGIN role has execute rights.
CREATE FUNCTION post_pair(c uuid,o uuid,key text,k text,src text,dst text,n bigint)
 RETURNS void LANGUAGE plpgsql AS $$
DECLARE a wallet_accounts; da bigint; dh bigint;
BEGIN
 IF n=0 THEN RETURN; END IF;
 IF n<0 THEN RAISE EXCEPTION 'invalid amount' USING ERRCODE='22023'; END IF;
 a=wallet_lock(c);
 da=CASE WHEN src='available' THEN -n WHEN dst='available' THEN n ELSE 0 END;
 dh=CASE WHEN src='held' THEN -n WHEN dst='held' THEN n ELSE 0 END;
 IF a.available+da<0 OR a.held+dh<0 THEN RAISE EXCEPTION 'insufficient funds' USING ERRCODE='P4001'; END IF;
 UPDATE wallet_accounts SET available=available+da,held=held+dh,version=version+1 WHERE customer_id=c RETURNING * INTO a;
 INSERT INTO wallet_ledger(operation,customer_id,order_id,kind,debit,credit,amount,available_after,held_after)
 VALUES(key,c,o,k,src,dst,n,a.available,a.held);
END $$;

CREATE FUNCTION shop_actor(proof bytea) RETURNS uuid LANGUAGE plpgsql AS $$
DECLARE c uuid;
BEGIN
 SELECT u.id INTO c FROM customers u JOIN sessions s ON s.customer_id=u.id
 WHERE s.shop_proof=sha256(proof) AND NOT s.revoked AND s.expires_at>clock_timestamp()
 AND s.last_seen>clock_timestamp()-interval '30 minutes' AND u.verified AND NOT u.frozen
 FOR UPDATE OF u FOR SHARE OF s;
 IF c IS NULL THEN RAISE EXCEPTION 'not authorized' USING ERRCODE='P4002'; END IF;
 RETURN c;
END $$;

CREATE FUNCTION checkout_event(o uuid,k text,d jsonb DEFAULT '{}') RETURNS void LANGUAGE sql AS $$
 INSERT INTO shop_events(order_id,kind,details) VALUES(o,k,d)
$$;
CREATE FUNCTION mark_paid(o orders,txid text,proof jsonb) RETURNS void LANGUAGE plpgsql AS $$
DECLARE ch payment_channels;
BEGIN
 IF o.status NOT IN ('pending','processing','review') THEN RAISE EXCEPTION 'closed order' USING ERRCODE='P4003'; END IF;
 IF o.external_due>0 THEN
  SELECT * INTO STRICT ch FROM payment_channels WHERE id=o.channel_id;
  INSERT INTO receipts(provider,environment,merchant,transaction_id,order_id,amount,evidence)
   VALUES(ch.kind,ch.environment,ch.merchant,txid,o.id,o.external_due,proof);
 END IF;
 IF o.kind='topup' THEN
  PERFORM post_pair(o.customer_id,o.id,o.id||':topup','topup','clearing','available',o.total);
 ELSE
  PERFORM post_pair(o.customer_id,o.id,o.id||':wallet',
   CASE WHEN o.external_due>0 THEN 'capture' ELSE 'purchase' END,
   CASE WHEN o.external_due>0 THEN 'held' ELSE 'available' END,'sales',o.wallet);
  PERFORM post_pair(o.customer_id,o.id,o.id||':external','external','clearing','sales',o.external_due);
  INSERT INTO fulfillment_jobs(order_id,state) VALUES(o.id,'ready');
 END IF;
 UPDATE orders SET status=CASE WHEN kind='topup' THEN 'fulfilled' ELSE 'paid' END,
   paid_at=clock_timestamp(),revision=revision+1 WHERE id=o.id;
 UPDATE payment_intents SET state='succeeded',lease=NULL,lease_until=NULL WHERE order_id=o.id;
 UPDATE wise_reviews SET state='matched' WHERE order_id=o.id AND state='proposed';
 PERFORM checkout_event(o.id,'paid');
END $$;

CREATE FUNCTION close_unpaid(o orders,terminal text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
 IF o.status NOT IN ('pending','processing') OR terminal NOT IN ('expired','failed','canceled') THEN
  RAISE EXCEPTION 'invalid close' USING ERRCODE='P4003';
 END IF;
 PERFORM post_pair(o.customer_id,o.id,o.id||':release','release','held','available',o.wallet);
 UPDATE payment_intents SET state=terminal,lease=NULL,lease_until=NULL WHERE order_id=o.id;
 UPDATE orders SET status=terminal,revision=revision+1 WHERE id=o.id;
 PERFORM checkout_event(o.id,terminal);
END $$;
