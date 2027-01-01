"""Fault injection for a disposable SQLx-migrated shop only."""

from portal_db import sql
from commerce import write


def test_rollback(order, single, wait, admin_order, done):
    # Trip the last write of a real delivery. No subscription or mapping may survive.
    sql("""CREATE FUNCTION public.fail_test_issue() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.action='commerce.delivered' THEN RAISE EXCEPTION 'fixture'; END IF;RETURN NEW;END $$;
    CREATE TRIGGER fail_test_issue BEFORE INSERT ON public.audit FOR EACH ROW EXECUTE FUNCTION public.fail_test_issue()""")
    count = sql("SELECT count(*) FROM public.subscriptions")
    try:
        oid = order(single)
        wait(oid, lambda o: o["job"] == "retry")
        assert sql("SELECT count(*) FROM public.subscriptions") == count
        sql(
            f"UPDATE portal.fulfillment_jobs SET created_at=now()-interval '16 minutes' WHERE order_id='{oid}'"
        )
        wait(oid, lambda o: o["job"] == "alert")
        assert (
            sql(
                f"SELECT lease IS NULL AND lease_until IS NULL FROM portal.fulfillment_jobs WHERE order_id='{oid}'"
            )
            == "t"
        )
        assert (
            sql(
                f"SELECT count(*) FROM portal.shop_events WHERE order_id='{oid}' AND kind='delivery_overdue'"
            )
            == "1"
        )
    finally:
        sql(
            "DROP TRIGGER fail_test_issue ON public.audit; DROP FUNCTION public.fail_test_issue()"
        )
    write("orders/" + oid + "/retry", dict(expected=admin_order(oid)["revision"]))
    done(oid)
    assert int(sql("SELECT count(*) FROM public.subscriptions")) == int(count) + 1
    assert (
        sql(
            "SELECT count(*) FROM (SELECT id FROM portal.journal_lines GROUP BY id HAVING count(*)<>2 OR sum(minor)<>0) bad"
        )
        == "0"
    )
    assert (
        sql("SELECT count(*) FROM portal.wallet_accounts WHERE held<0 OR available<0")
        == "0"
    )
    for statement in [
        "DELETE FROM portal.wallet_ledger",
        "UPDATE portal.wallet_ledger SET amount=1",
    ]:
        try:
            sql(statement)
        except RuntimeError as e:
            assert "immutable" in str(e)
        else:
            raise AssertionError("mutable ledger")
    print(
        "PASS delivery rollback at final write, 15-minute escalation, retry, balanced immutable journal",
        flush=True,
    )
