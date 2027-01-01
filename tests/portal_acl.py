"""Independent observers check visibility while the actual grant script is in progress."""

import subprocess
from pathlib import Path
from isolated import local_pg


def atomic_replay(sql):
    docker, _ = local_pg()
    script = Path("deploy/runtime.sql").read_text()
    assert script.count("ALTER DEFAULT PRIVILEGES FOR ROLE hub_owner") == 3
    assert (
        sql(
            "SELECT tableowner FROM pg_tables WHERE schemaname='public' AND tablename='roles'"
        )
        == "hub_owner"
    )
    assert (
        sql(
            "SELECT count(*) FROM pg_views WHERE schemaname='portal' AND viewowner='portal_owner' AND viewname IN ('live_site','live_catalog')"
        )
        == "2"
    )
    assert (
        sql("""SELECT count(*) FROM pg_class WHERE relnamespace='portal'::regnamespace
        AND relname IN ('live_site','live_catalog') AND reloptions @> ARRAY['security_barrier=true']""")
        == "2"
    )
    acl = """SELECT relname,relacl::text FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind IN ('r','v','S') ORDER BY relname"""
    before = sql(acl)
    # A failed transaction must leave the original grants visible to other sessions.
    prefix = script.split("GRANT USAGE ON SCHEMA", 1)[0]
    command = docker[:-1] + [
        "-i",
        "-e",
        "APP_KEY",
        docker[-1],
        "psql",
        "-XAtq",
        "-v",
        "ON_ERROR_STOP=1",
        "-U",
        "postgres",
        "-d",
        "hub",
    ]
    with subprocess.Popen(
        command,
        stdin=subprocess.PIPE,
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
    ) as p:
        p.stdin.write(
            prefix + "SELECT has_table_privilege('hub_app','public.roles','SELECT');\n"
        )
        p.stdin.flush()
        assert p.stdout.readline().strip() == "f"
        assert sql("SELECT count(*)>0 FROM public.roles", "hub_app") == "t"
        p.stdin.write("SELECT 1/0;\n")
        p.stdin.close()
        assert p.wait(timeout=10) != 0
    assert sql(acl) == before
    sql(script, keys=("APP_KEY",))
    assert sql(acl) == before
    sql("SELECT * FROM public._sqlx_migrations", "hub_app", True)
    sql("DELETE FROM public.audit", "hub_app", True)
    print(
        "PASS rollback, independent reader during REVOKE, exact ACL replay, owners and two security barriers"
    )


def shop_denials(sql):
    n = 0
    for role in [
        "portal_runtime",
        "hub_app",
        "portal_settlement",
        "portal_hook",
        "hub_fulfill",
    ]:
        for query in (
            "SELECT * FROM portal.payment_channels",
            "SELECT * FROM portal.resolutions",
            "SELECT * FROM portal.inbox_items",
            "SELECT * FROM portal.suspended_services",
            "SELECT * FROM public.billing_window",
            "SELECT * FROM portal.announcements",
            "SELECT * FROM portal.announcement_reads",
            "UPDATE portal.customer_services SET paused=false",
            "SELECT portal.service_view(null)",
            "SELECT public.service_change(null,null,null,null,null,null,null)",
            "SELECT public.service_usage(null,null,null,null,null)",
            "SELECT public.service_role(null,null,null,null)",
            "SELECT portal.finish_return(null,null,null,null)",
            "SELECT portal.resolve_order(null,null,null,null)",
            "SELECT portal.shop_reader(null)",
            "DELETE FROM portal.wallet_ledger",
            "UPDATE portal.wallet_accounts SET available=1",
            "SELECT * FROM portal.orders",
            "UPDATE portal.orders SET status='paid'",
            "DELETE FROM portal.receipts",
            "UPDATE portal.wise_reviews SET state='approved'",
            "SELECT portal.post_pair(null,null,null,null,null,null,0)",
            "SELECT portal.mark_paid(null,null,null)",
            "SELECT portal.record_fact(null,null,null)",
        ):
            sql(query, role, True)
            n += 1
        for owner, query in {
            "portal_runtime": "SELECT portal.shop_read(null,'cart','{}')",
            "portal_settlement": "SELECT portal.claim_payment('live')",
            "portal_hook": "SELECT portal.hook_channel(null)",
            "hub_fulfill": "SELECT portal.claim_delivery()",
            "hub_app": "SELECT portal.shop_admin('channels.read','{}','fixture','{}',true)",
        }.items():
            if role != owner:
                sql(query, role, True)
                n += 1
            elif role != "portal_runtime":
                sql(query, role)
        for owner, statement in [
            ("portal_runtime", "SELECT portal.inbox(null,'list','{}')"),
            ("portal_runtime", "SELECT portal.service_center(null,'list','{}',null)"),
            ("hub_app", "SELECT portal.customer_ops(null,null,null,null,null)"),
            ("hub_app", "SELECT portal.check_binding(null,null,null,null)"),
            ("hub_fulfill", "SELECT portal.remind_services()"),
        ]:
            if role != owner:
                sql(statement, role, True)
                n += 1
        if role != "portal_hook":
            sql("SELECT portal.record_bank_debit(null,null,null,null)", role, True)
            n += 1
        if role != "portal_settlement":
            sql("SELECT portal.bank_debit_seen(null,null)", role, True)
            n += 1
        if role != "hub_app":
            sql("INSERT INTO public.subscriptions DEFAULT VALUES", role, True)
            sql("SELECT secret FROM public.nodes", role, True)
            n += 2
    return n
