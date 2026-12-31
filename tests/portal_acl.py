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
