"""Migrate an isolated DB from archived binaries supplied by the caller.

Pass the directory holding the two original executables and the old deploy
files. No old migrations are replayed or edited by this test.
"""

import os
import sys
from pathlib import Path
from uuid import uuid4
import subprocess
from portal_ci import database, check


def branch():
    from portal_db import setup, sql

    source = Path(sys.argv[1]).resolve(strict=True)
    version = int(sys.argv[2])
    assert version in (3, 15, 21, 27)

    def script(name, *keys):
        sql((source / "deploy" / (name + ".sql")).read_text(), keys=keys)

    script("identities", "PORTAL_APP_KEY", "PORTAL_MIGRATION_KEY", "HUB_MIGRATION_KEY")
    if version >= 15:
        script("payment-roles", "SETTLEMENT_KEY", "HOOK_KEY", "FULFILL_KEY")
    for name in ("hub", "portal"):
        subprocess.run(
            [source / (name + "-api"), "migrate"],
            env=dict(
                PATH=os.environ["PATH"],
                DATABASE_URL=os.environ[name.upper() + "_MIGRATION_URL"],
                BOOTSTRAP_KEY=os.environ["BOOTSTRAP_KEY"],
            ),
            check=True,
        )
    script("runtime", "APP_KEY")
    script("portal-grants")
    if version >= 15:
        script("fulfillment")
    history = "SELECT version,encode(checksum,'hex') FROM portal._sqlx_migrations WHERE success ORDER BY version"
    hub_history = history.replace("portal._sqlx_migrations", "public._sqlx_migrations")
    hub_before = sql(hub_history).splitlines()
    assert len(hub_before) == (18 if version == 27 else 17)
    before = sql(history).splitlines()
    assert len(before) == version
    uid = str(uuid4())
    sql(f"""INSERT INTO portal.customers(id,email,password_phc,locale,verified)
        VALUES ('{uid}','buyer@example.test','$argon2id$test','en',true);
        INSERT INTO portal.sessions(id,customer_id,digest,device,expires_at)
        VALUES(gen_random_uuid(),'{uid}',sha256('old'),'legacy',now()+interval '1 day');""")
    if version >= 15:
        topup, stuck, channel = uuid4(), uuid4(), uuid4()
        sql(f"""SET search_path=portal;
        INSERT INTO sessions(id,customer_id,digest,device,expires_at,shop_proof)
          VALUES(gen_random_uuid(),'{uid}',sha256('new'),'valid',now()+interval '1 day',sha256('proof'));
        INSERT INTO payment_channels(id,kind,environment,merchant,version,key_id,credential,hook_secret)
         VALUES('{channel}','stripe','sandbox','demo',1,'sample','sample','sample');
        INSERT INTO orders(id,customer_id,kind,status,total,wallet,external_due,channel_id,brand,locale,terms,expires_at)
        SELECT '{topup}','{uid}','topup','pending',500,0,500,'{channel}','{{}}','en',terms,now()+interval '1 hour' FROM commerce_policy;
        INSERT INTO orders(id,customer_id,kind,status,total,wallet,external_due,channel_id,brand,locale,terms,expires_at)
        SELECT '{stuck}','{uid}','purchase','review',200,75,125,'{channel}','{{}}','en',terms,now()-interval '1 hour' FROM commerce_policy;
        INSERT INTO payment_intents(order_id,channel_id,reference,external_id,state,quote_until,note)
         SELECT id,channel_id,id::text,id::text,'review',expires_at,'reconciling' FROM orders;
        SELECT mark_paid(o,'tx','{{}}') FROM orders o WHERE id='{topup}';
        SELECT request_refund(o,125,'admin','test') FROM orders o WHERE id='{topup}';
        UPDATE refunds SET state='review';
        SELECT post_pair('{uid}','{stuck}','old-hold','hold','available','held',75);""")
    if version >= 21:
        # This installed release already tracks dispatch. Seed a sent request
        # and compare the exact marker (the 15-migration version backfills it).
        marker = sql(
            "UPDATE portal.refunds SET dispatched_at=created_at RETURNING dispatched_at"
        )
        assert marker
    if version == 27:
        import json

        # Use the archived fan-out implementation, keeping one original
        # alias read and the other unread. Include a personal deep link.
        for idx in range(2):
            translations = {
                tag: dict(title=tag, body="body")
                for tag in ["en", "zh-CN", "zh-TW", "ko", "ja", "ru"]
            }
            msg = json.dumps(dict(expected=0, translations=translations, reason="seed"))
            aid = sql(
                f"""SELECT portal.customer_ops('products.announce','{msg}','admin','{{}}',true)->>'id'""",
                "hub_app",
            )
            msg = json.dumps(dict(expected=1, resource=aid, reason="seed"))
            sql(
                f"""SELECT portal.customer_ops('products.broadcast','{msg}','admin','{{}}',true)""",
                "hub_app",
            )
        sql(f"""INSERT INTO portal.inbox_items(customer_id,event_key,category,template)
            VALUES('{uid}','personal','expiry','soon');
            UPDATE portal.inbox_items SET read_at=now() WHERE notice_id='{aid}'""")

        def mail():
            return json.loads(
                sql("""SELECT portal.inbox('proof','list','{}')""", "portal_runtime")
            )

        old = mail()
        assert len([m for m in old["items"] if m["template"] == "notice"]) == 2
    setup()
    setup()
    if version == 27:
        current_mail = mail()
        assert (
            current_mail["items"] == old["items"]
            and current_mail["unread"] == old["unread"]
        )
        assert (
            sql(
                "SELECT count(*) FROM portal.announcement_reads WHERE legacy_id IS NOT NULL"
            )
            == "2"
        )
        for item in old["items"]:
            if item["template"] == "notice":
                msg = json.dumps(dict(id=item["id"]))
                assert (
                    json.loads(
                        sql(
                            f"""SELECT portal.inbox('proof','list','{msg}')->'selected'""",
                            "portal_runtime",
                        )
                    )
                    == item
                )
                sql(
                    f"""SELECT portal.inbox('proof','read','{msg}')""", "portal_runtime"
                )
        assert mail()["unread"] == old["unread"] - 1
        print(
            "PASS archived shared announcement bodies, legacy alias and deep link reads, personal history preserved"
        )
    if version >= 21:
        assert sql("SELECT dispatched_at FROM portal.refunds") == marker
    current = sql(history).splitlines()
    hub_after = sql(hub_history).splitlines()
    assert len(hub_after) == 19 and hub_after[: len(hub_before)] == hub_before
    assert len(current) == 32 and current[:version] == before
    assert sql("SELECT revoked FROM portal.sessions WHERE device='legacy'") == "t"
    assert (
        sql(
            "SELECT count(*) FROM pg_class WHERE relnamespace='portal'::regnamespace AND relkind='v' AND NOT coalesce(reloptions @> ARRAY['security_barrier=true'],false)"
        )
        == "0"
    )
    assert (
        sql(
            "SELECT count(*) FROM pg_proc WHERE pronamespace='portal'::regnamespace AND prosecdef AND (has_function_privilege('public',oid,'execute') OR NOT coalesce(proconfig @> ARRAY['search_path=pg_catalog, portal, pg_temp'],false))"
        )
        == "0"
    )
    if version >= 15:
        assert sql("SELECT revoked FROM portal.sessions WHERE device='valid'") == "f"
        assert (
            sql(
                "SELECT portal.shop_read('proof','wallet','{}')->>'held'",
                "portal_runtime",
            )
            == "200"
        )
        assert (
            sql(
                "SELECT state='review' AND dispatched_at IS NOT NULL FROM portal.refunds"
            )
            == "t"
        )
        # Grant a separate, minimal, non-interactive checker on this fresh cluster.
        sql(
            "INSERT INTO public.roles(name,permissions,groups) VALUES ('checker',ARRAY['commerce.global','commerce.orders.read','commerce.orders.approve'],'{}'); INSERT INTO public.principals(name,role,secret) VALUES ('checker','checker',gen_random_uuid()::text)"
        )
        for oid, action in [(topup, "refund_void"), (stuck, "close_unpaid")]:
            rid = sql("SELECT id FROM portal.refunds")
            case = sql(
                f"""SELECT portal.shop_admin('orders.propose',jsonb_build_object('resource','{oid}','reason','documented','expected',(portal.shop_admin('orders.detail','{{"resource":"{oid}"}}','admin','{{}}',true)->>'revision')::int,'action','{action}','refund_id','{rid}','evidence','verified'),'admin','{{}}',true)->>'operation_id'""",
                "hub_app",
            )
            sql(
                f"""SELECT portal.shop_admin('orders.approve',jsonb_build_object('resource','{oid}','reason','checked','expected',(portal.shop_admin('orders.detail','{{"resource":"{oid}"}}','checker','{{}}',true)->>'revision')::int,'review_id','{case}','evidence','bank'),'checker','{{}}',true)""",
                "hub_app",
            )
        assert sql("SELECT available,held FROM portal.wallet_accounts") == "500|0"
        assert (
            sql("SELECT count(*) FROM portal.resolutions WHERE state='approved'") == "2"
        )
        assert sql("SELECT count(*) FROM portal.receipts") == "1"
    from portal_acl import shop_denials

    print(
        "PASS archived upgrade",
        version,
        "to",
        len(current),
        shop_denials(sql),
        "role denials, original checksums, session and financial state",
    )


if __name__ == "__main__":
    with database() as env:
        os.environ.update(env)
        branch()
        check(env, "schema")
