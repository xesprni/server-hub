"""Exercise the real binaries against disposable, volume-only PostgreSQL 18."""

import os
import secrets
import socket
import subprocess
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from contextlib import ExitStack
from pathlib import Path
from urllib.parse import quote

from bootstrap_fixture import early, histories, histories_one, settings
from bootstrap_matrix import matrix
from portal_ci import database, loopback, server, check

rejections = []


def service(portal, auto):
    config = settings(os.environ, portal)
    if not auto:
        config = {"DATABASE_URL": config["DATABASE_URL"]}
    if portal:
        config.update(
            PORTAL_KEY=os.environ["PORTAL_KEY"], PORTAL_ORIGIN="https://portal.example.invalid"
        )
    else:
        config["CONSOLE_ORIGIN"] = "https://console.example.invalid"
    return ("portal-api" if portal else "hub-api"), config


def reject(app, env, reason, *args, release=False):
    binary = "target/" + ("release" if release else "debug") + "/" + app
    outcome = subprocess.run(
        [binary, *args], env={**env, "BIND": loopback()}, capture_output=True, timeout=35, text=True
    )
    assert outcome.returncode != 0
    output = outcome.stdout + outcome.stderr
    assert "postgres://" not in output and "postgresql://" not in output
    for key, value in os.environ.items():
        if (key.endswith("_KEY") or key == "POSTGRES_PASSWORD") and value:
            assert value not in output
    assert reason in output, (app, reason)
    rejections.append(reason)
    return output


def idle(sql):
    assert (
        sql("""SELECT count(*) FROM pg_stat_activity
       WHERE backend_type='client backend' AND pid<>pg_backend_pid() AND usename NOT IN
         ('hub_app','portal_runtime','portal_settlement','portal_hook','hub_fulfill')""")
        == "0"
    )
    assert sql("SELECT count(*) FROM pg_locks WHERE locktype='advisory'") == "0"


def simultaneous(sql, count, auto=True):
    start = time.monotonic()
    with ExitStack() as stack:
        contexts = []
        for i in range(count):
            app, config = service(i % 2 == 1, auto)
            contexts.append(server(app, **config))
        with ThreadPoolExecutor(count) as executor:
            results = [executor.submit(context.__enter__) for context in contexts]
        for context, future in zip(contexts, results):
            if future.exception() is None:
                stack.push(context)
        for future in results:
            future.result()
        elapsed = time.monotonic() - start
        idle(sql)
        for name in ("hub_app", "portal_runtime"):
            assert (
                int(sql(f"SELECT count(*) FROM pg_stat_activity WHERE usename='{name}'")) >= count // 2
            )
        print(
            "PASS", count, "simultaneous HTTP ready", "auto" if auto else "low", round(elapsed, 3), "s"
        )


def standalone(sql):
    early(sql, "hub", 18, "postgres")
    sql("CREATE FUNCTION public.service_usage() RETURNS int LANGUAGE sql AS 'SELECT 1'")
    old = histories_one(sql, "hub", "public")
    simultaneous(sql, 2)
    after = histories(sql)
    assert [len(rows) for rows in after.values()] == [23, 32] and after["public"][:18] == old
    assert (
        sql("SELECT proowner::regrole FROM pg_proc WHERE oid='public.service_usage()'::regprocedure")
        == "postgres"
    )
    print("PASS standalone Hub 18, owner transfer before 0023 and unrelated overload preserved")


def upgrade(sql, version):
    sql(
        Path("deploy/identities.sql").read_text(),
        keys=("PORTAL_APP_KEY", "PORTAL_MIGRATION_KEY", "HUB_MIGRATION_KEY"),
    )
    if version > 3:
        sql(
            Path("deploy/payment-roles.sql").read_text(),
            keys=("SETTLEMENT_KEY", "HOOK_KEY", "FULFILL_KEY"),
        )
    early(sql, "hub", 17, "hub_owner")
    early(sql, "portal", version, "portal_owner")
    sql("""INSERT INTO public.roles(name,permissions,groups) VALUES ('fixture','{}','{}');
        INSERT INTO portal.customers(id,email,password_phc,locale,verified)
        VALUES(gen_random_uuid(),'fixture@example.invalid','$argon2id$test','en',true)""")
    old = histories(sql)
    for portal in (False, True):
        reject(*service(portal, False), "runtime")
    simultaneous(sql, 6)
    after = histories(sql)
    assert [len(rows) for rows in after.values()] == [23, 32]
    for key, rows in old.items():
        assert after[key][: len(rows)] == rows
    assert sql("SELECT name FROM public.roles WHERE name='fixture'") == "fixture"
    assert sql("SELECT locale FROM portal.customers WHERE email='fixture@example.invalid'") == "en"
    print("PASS preserved Hub 17 and Portal", version, "histories, sample role and customer")


def negative(sql):
    for portal in (False, True):
        app, low = service(portal, False)
        _, high = service(portal, True)
        for bad in ("/bad-name", "/name%22", "/" + "a" * 64):
            reject(app, {**low, "DATABASE_URL": low["DATABASE_URL"][:-4] + bad}, "identifier")
        reject(app, {**high, "BOOTSTRAP_MAINTENANCE_DB": 'bad"name'}, "identifier")
        reject(
            app,
            {
                **high,
                "BOOTSTRAP_DATABASE_URL": high["BOOTSTRAP_DATABASE_URL"].replace(
                    "//postgres:", "//bad-name:"
                ),
            },
            "identifier",
        )
        reject(app, {**low, "DATABASE_URL": os.environ["LAB_OWNER_URL"]}, "runtime role")
        reject(
            app, {**high, "DATABASE_URL": low["DATABASE_URL"] + "?user=postgres"}, "unsafe connection"
        )
        reject(app, {**high, "DATABASE_URL": low["DATABASE_URL"].replace("@", "bad@")}, "28P01")
        reject(app, {**low, "DATABASE_URL": low["DATABASE_URL"][:-3] + "absent"}, "3D000")
        reject(app, low, "requires BOOTSTRAP_DATABASE_URL", "migrate")
        for key, value in [("P2_SANDBOX", "1"), ("PORTAL_MAILBOX", "local")]:
            reject(app, {**high, key: value}, "forbidden", "migrate", release=True)
        idle(sql)

    sql("CREATE DATABASE blank")
    app, low = service(False, False)
    reject(app, {**low, "DATABASE_URL": low["DATABASE_URL"][:-3] + "blank"}, "runtime")
    with socket.socket() as unused:
        unused.bind(("127.0.0.1", 0))
        bad = low["DATABASE_URL"].split("@")[0] + "@127.0.0.1:" + str(unused.getsockname()[1]) + "/hub"
        start = time.monotonic()
        output = reject(app, {**low, "DATABASE_URL": bad}, "Error: runtime connection")
        assert output.count("retrying") == 6 and time.monotonic() - start >= 4
    for change, undo in [
        ("ALTER ROLE hub_app CREATEDB", "ALTER ROLE hub_app NOCREATEDB"),
        ("GRANT hub_owner TO portal_hook", "REVOKE hub_owner FROM portal_hook"),
        (
            "GRANT SELECT ON portal.wallet_ledger TO portal_runtime",
            "REVOKE SELECT ON portal.wallet_ledger FROM portal_runtime",
        ),
        (
            "REVOKE EXECUTE ON FUNCTION portal.claim_payment(text) FROM portal_settlement",
            "GRANT EXECUTE ON FUNCTION portal.claim_payment(text) TO portal_settlement",
        ),
    ]:
        sql(change)
        for portal in (False, True):
            other, config = service(portal, False)
            reject(other, config, "unsafe")
        sql(undo)
    sql("ALTER TABLE public.audit ADD COLUMN unexpected integer")
    reject(*service(False, False), "unsafe")
    reject(*service(True, True), "unexpected database structure")
    sql("ALTER TABLE public.audit DROP COLUMN unexpected")
    for schema in ("public", "portal"):
        ledger = schema + "._sqlx_migrations"
        for update, reason in [
            ("SET success=false WHERE version=1", "dirty"),
            ("SET checksum=sha256('invalid') WHERE version=1", "checksum mismatch"),
        ]:
            original = sql(f"SELECT encode(checksum,'hex') FROM {ledger} WHERE version=1")
            sql(f"UPDATE {ledger} {update}")
            for portal in (False, True):
                for auto in (False, True):
                    reject(*service(portal, auto), reason)
            sql(f"UPDATE {ledger} SET success=true,checksum=decode('{original}','hex') WHERE version=1")
        last = sql(f"SELECT max(version) FROM {ledger}")
        sql(f"UPDATE {ledger} SET version=999 WHERE version={last}")
        reject(*service(False, True), "non-contiguous")
        sql(f"UPDATE {ledger} SET version={last} WHERE version=999")
    idle(sql)
    print(
        "PASS invalid DSNs and roles, missing/empty database, credentials, release guards, backoff, grants, corrupt histories"
    )


def lock_timeout(sql):
    from portal_db import docker

    cmd = docker[:-1] + ["-i", docker[-1], "psql", "-XAtq", "-U", "postgres", "-d", "hub"]
    with subprocess.Popen(cmd, stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as holder:
        holder.stdin.write(
            "BEGIN; SELECT pg_advisory_xact_lock(hashtextextended('server-hub.bootstrap',0)); SELECT 1;\n"
        )
        holder.stdin.flush()
        assert holder.stdout.readline().strip() == "" and holder.stdout.readline().strip() == "1"
        app, config = service(False, True)
        reject(app, {**config, "BOOTSTRAP_TIMEOUT_SECONDS": "1"}, "timed out")
        holder.stdin.close()
        assert holder.wait(timeout=5) == 0
    idle(sql)
    print("PASS bootstrap lock timeout and release")


def explicit(sql):
    # One deliberate failure after all DDL must roll back both histories and
    # cluster roles. Only the non-transactional database creation may remain.
    app, config = service(True, True)
    del config["BOOTSTRAP_KEY"]
    reject(app, config, "BOOTSTRAP_KEY", "migrate")
    idle(sql)
    assert not sql("SELECT to_regclass('public._sqlx_migrations')")
    assert sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('hub_owner','portal_owner')") == "0"
    assert sql("SELECT count(*) FROM pg_roles WHERE rolname IN ('hub_app','portal_runtime')") == "0"

    def migrate(number):
        app, config = service(number % 2 == 1, True)
        name = ["hub", "other_one", "other_two"][number // 2]
        for key in ("DATABASE_URL", "BOOTSTRAP_DATABASE_URL"):
            config[key] = config[key][:-3] + name
        subprocess.run(["target/debug/" + app, "migrate"], env=config, check=True, timeout=30)

    with ThreadPoolExecutor(6) as executor:
        list(executor.map(migrate, range(6)))
    idle(sql)
    simultaneous(sql, 2, False)
    assert [len(rows) for rows in histories(sql).values()] == [23, 32]
    print("PASS atomic rollback, 6 concurrent migrators on 3 targets and runtime-only startup")

    sql("CREATE ROLE limited_installer LOGIN; GRANT CONNECT ON DATABASE postgres TO limited_installer")
    sql(
        "\\getenv test_key HUB_MIGRATION_KEY\nALTER ROLE limited_installer PASSWORD :'test_key';",
        keys=("HUB_MIGRATION_KEY",),
    )
    app, config = service(False, True)
    admin = config["BOOTSTRAP_DATABASE_URL"].split("@")[1]
    config["BOOTSTRAP_DATABASE_URL"] = (
        "postgres://limited_installer:"
        + os.environ["HUB_MIGRATION_KEY"]
        + "@"
        + admin[:-3]
        + "forbidden"
    )
    config["DATABASE_URL"] = config["DATABASE_URL"][:-3] + "forbidden"
    reject(app, config, "create database failed (SQLSTATE 42501)", "migrate")
    assert sql("SELECT count(*) FROM pg_database WHERE datname='forbidden'") == "0"
    idle(sql)


def cold(sql):
    simultaneous(sql, 8)
    matrix(sql)
    original = histories(sql)
    assert [len(rows) for rows in original.values()] == [23, 32]
    marker = """SELECT xmin FROM hub_bootstrap.state;
        SELECT xmin FROM pg_authid WHERE rolname IN ('hub_app','portal_runtime','portal_hook',
        'hub_fulfill','portal_settlement') ORDER BY rolname;
        SELECT xmin FROM public.principals WHERE name='admin'"""
    before = sql(marker)
    for _ in range(3):
        simultaneous(sql, 2)
    for portal in (False, True):
        app, config = service(portal, True)
        subprocess.run(["target/debug/" + app, "migrate"], env=config, check=True, timeout=30)
        idle(sql)
    simultaneous(sql, 2, False)
    assert histories(sql) == original and sql(marker) == before
    print("PASS 55 checksums, unchanged histories, role and admin rows, no high sessions")
    negative(sql)
    lock_timeout(sql)
    sql(
        "GRANT SELECT ON portal.wallet_ledger TO portal_runtime;"
        "REVOKE EXECUTE ON FUNCTION portal.claim_payment(text) FROM portal_settlement"
    )
    simultaneous(sql, 2)
    matrix(sql)
    sql(
        "ALTER ROLE hub_app SET default_transaction_read_only=on;"
        "ALTER ROLE portal_runtime SET default_transaction_read_only=on"
    )
    simultaneous(sql, 2, False)
    sql("DELETE FROM portal._sqlx_migrations WHERE version=32")
    reject(*service(False, False), "behind")
    reject(*service(True, True), "differs from last successful bootstrap")
    assert sql("SELECT count(*) FROM portal._sqlx_migrations") == "31"
    idle(sql)


if __name__ == "__main__":
    if len(sys.argv) > 1:
        from portal_db import sql

        if sys.argv[1] == "cold":
            cold(sql)
        elif sys.argv[1] == "standalone":
            standalone(sql)
        elif sys.argv[1] == "explicit":
            explicit(sql)
        else:
            upgrade(sql, int(sys.argv[1]))
        print("PASS", len(rejections), "startup refusals")
    else:
        for variant in ("standalone", "cold", "explicit", "3", "15"):
            with database(create=variant not in ("cold", "explicit")) as env:
                if variant == "cold":
                    special = secrets.token_hex(24) + "' @:?#%$\\"
                    env["DATABASE_URL"] = env["DATABASE_URL"].replace(
                        env["APP_KEY"], quote(special, safe="")
                    )
                    env["APP_KEY"] = special
                check(env, "bootstrap_ci", variant)
