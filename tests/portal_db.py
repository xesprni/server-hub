"""Run only on a new local, dedicated cluster. Also exercise the legacy ACL upgrade."""

import os, subprocess, sys
from pathlib import Path
from urllib.parse import urlsplit
from isolated import local_pg

docker, url = local_pg()
db = docker[-1]
assert db.startswith("hub-lab-layer-p1-")
assert (
    "volume"
    == subprocess.check_output(
        docker[:-2] + ["inspect", "-f", "{{range .Mounts}}{{.Type}}{{end}}", db],
        text=True,
    ).strip()
)


def sql(text, role="postgres", denied=False, keys=()):
    cmd = docker[:-1] + ["-i"]
    for key in keys:
        cmd.extend(["-e", key])
    p = subprocess.run(
        cmd + [db, "psql", "-XAtq", "-v", "ON_ERROR_STOP=1", "-U", role, "-d", "hub"],
        input=text,
        text=True,
        capture_output=True,
        check=False,
    )
    if denied:
        assert p.returncode != 0 and (
            "permission denied" in p.stderr or "must be" in p.stderr
        ), (role, text, p.returncode, p.stderr.splitlines()[:1])
    else:
        if p.returncode:
            raise RuntimeError(p.stderr.splitlines()[0].split("LINE")[0][:100])
        return p.stdout.strip()


def migrate(app, role, source):
    target = os.environ[source]
    p = urlsplit(target)
    assert (p.hostname, p.port, p.username, p.path) == (
        "127.0.0.1",
        urlsplit(url).port,
        role,
        "/hub",
    )
    assert not p.query and not p.fragment
    subprocess.run(
        ["target/debug/" + app, "migrate"],
        check=True,
        env={
            "DATABASE_URL": target,
            "BOOTSTRAP_KEY": os.environ["BOOTSTRAP_KEY"],
            "PATH": os.environ["PATH"],
        },
    )


def setup():
    sql(
        Path("deploy/identities.sql").read_text(),
        keys=("PORTAL_APP_KEY", "PORTAL_MIGRATION_KEY", "HUB_MIGRATION_KEY"),
    )
    sql(
        Path("deploy/payment-roles.sql").read_text(),
        keys=("SETTLEMENT_KEY", "HOOK_KEY", "FULFILL_KEY"),
    )
    migrate("hub-api", "hub_migrator", "HUB_MIGRATION_URL")
    migrate("portal-api", "portal_migrator", "PORTAL_MIGRATION_URL")
    sql(Path("deploy/runtime.sql").read_text(), keys=("APP_KEY",))
    sql(Path("deploy/portal-grants.sql").read_text())
    sql(Path("deploy/fulfillment.sql").read_text())


if __name__ == "__main__":
    if sys.argv[1] == "upgrade" and not sql("SELECT to_regclass('public.roles')"):
        # Recreate the pre-portal migrations and broad grants, without copying user data.
        migrate("hub-api", "postgres", "LAB_OWNER_URL")
        sql(
            "CREATE ROLE hub_app LOGIN; GRANT ALL ON ALL TABLES IN SCHEMA public TO hub_app;"
            "GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO hub_app;"
            "CREATE TABLE public.unrelated(x integer); GRANT ALL ON public.unrelated TO hub_app;"
            "INSERT INTO roles VALUES ('legacy_fixture','{}','{}','{}')"
        )
    assert sys.argv[1] in ("fresh", "upgrade")
    assert not sql("SELECT to_regclass('portal.customers')"), (
        "a new test database is required"
    )
    setup()
    setup()
    from portal_acl import atomic_replay

    atomic_replay(sql)
    assert sql("SELECT count(*) FROM public._sqlx_migrations") == "17"
    assert sql("SELECT count(*) FROM portal._sqlx_migrations") == "20"
    assert sql("SHOW search_path", "portal_runtime") == "pg_catalog, portal, pg_temp"
    assert sql("SHOW search_path", "hub_app") == "pg_catalog, public, pg_temp"
    assert sql("SELECT count(*) FROM portal.live_site", "portal_runtime") == "1"
    assert sql("SELECT count(*) FROM public.roles", "hub_app") != "0"
    if sys.argv[1] == "upgrade":
        assert (
            sql(
                "SELECT count(*) FROM public.roles WHERE name='legacy_fixture'",
                "hub_app",
            )
            == "1"
        )
        sql("SELECT * FROM public.unrelated", "hub_app", True)
    n = 2  # two additional post-replay refusals in atomic_replay
    for schema, owner in (("public", "hub_owner"), ("portal", "portal_owner")):
        sql(
            f"SET ROLE {owner}; SET search_path={schema}; CREATE TABLE acl_future(id bigserial);"
            "CREATE FUNCTION acl_fn() RETURNS int LANGUAGE sql AS 'SELECT 1'"
        )
        for role in (
            "hub_app",
            "portal_runtime",
            "portal_hook",
            "portal_settlement",
            "hub_fulfill",
        ):
            for statement in (
                "SELECT * FROM " + schema + "._sqlx_migrations",
                "SELECT * FROM " + schema + ".acl_future",
                "SELECT " + schema + ".acl_fn()",
                "SELECT nextval('" + schema + ".acl_future_id_seq')",
                "CREATE TABLE " + schema + ".no_ddl (x int)",
                "CREATE TEMP TABLE bad(i int)",
                "SET ROLE " + owner,
            ):
                sql(statement, role, True)
                n += 1
    for table in sql(
        "SELECT tablename FROM pg_tables WHERE schemaname='public'"
    ).splitlines():
        for verb in ("SELECT * FROM ", "DELETE FROM "):
            sql(verb + "public." + table, "portal_runtime", True)
            n += 1
    for role, queries in {
        "hub_app": [
            "SELECT * FROM portal.customers",
            "SELECT * FROM portal.sessions",
            "DELETE FROM public.audit",
            "UPDATE public.usage SET up=0",
            "DELETE FROM public.routing_versions",
            "UPDATE portal.publications SET revision=1",
            "UPDATE portal.customer_directory SET verified=true",
            "SELECT * FROM portal.recovery_codes",
        ],
        "portal_runtime": [
            "UPDATE portal.customers SET frozen=false",
            "INSERT INTO portal.customers(frozen) VALUES(false)",
            "INSERT INTO portal.sessions(revoked) VALUES(false)",
            "SELECT secret FROM public.nodes",
            "SELECT credential FROM public.subscriptions",
            "SELECT * FROM public.entitlements",
            "SELECT * FROM portal.brand_versions",
            "DELETE FROM portal.security_events",
            "UPDATE portal.skus SET minor=1",
            "SELECT * FROM portal.plans",
            "SELECT * FROM portal.operations",
            "SELECT nextval('public.nodes_id_seq')",
        ],
        "hub_migrator": ["SET ROLE portal_owner"],
        "portal_migrator": ["SET ROLE hub_owner"],
    }.items():
        for q in queries:
            sql(q, role, True)
            n += 1
    for role in [
        "portal_runtime",
        "hub_app",
        "portal_settlement",
        "portal_hook",
        "hub_fulfill",
    ]:
        for query in (
            "SELECT * FROM portal.payment_channels",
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
    for schema in ("portal", "public"):
        sql(f"DROP TABLE {schema}.acl_future; DROP FUNCTION {schema}.acl_fn()")
    if sys.argv[1] == "upgrade":
        sql("DROP TABLE public.unrelated")
    sql(Path("deploy/portal-revoke.sql").read_text())
    sql("SELECT * FROM portal.live_catalog", "portal_runtime", True)
    sql("SELECT * FROM portal.products", "hub_app", True)
    assert sql("SELECT count(*) FROM public.roles", "hub_app") != "0"
    setup()
    assert sql("SELECT count(*) FROM portal.live_site", "portal_runtime") == "1"
    n += 2
    print(
        "PASS",
        sys.argv[1],
        n,
        "denials; separate histories; repeatable grants and defaults",
    )
