"""Independent positive/negative ACL contract for runtime, owner and migration identities."""

from collections import defaultdict

ROLES = ("hub_app", "portal_runtime", "portal_hook", "portal_settlement", "hub_fulfill")

OWNERS = {"hub_owner": "public", "portal_owner": "portal"}
MIGRATORS = {"hub_migrator": "hub_owner", "portal_migrator": "portal_owner"}


def allowed():
    grants = defaultdict(set)

    def grant(role, scope, names, rights):
        for name in names.split():
            grants[role, scope + "." + name].update(rights.split())

    hub, runtime, hook, settlement, delivery = ROLES
    for role in ROLES:
        grant(role, "database", "target", "CONNECT")
        grant(role, "schema", "portal hub_bootstrap", "USAGE")
        grant(role, "hub_bootstrap", "history state", "SELECT")
    for role in (hub, delivery):
        grant(role, "schema", "public", "USAGE")
    grant(hub, "public", "balances entitlements node_group_roster", "SELECT")
    grant(
        hub,
        "public",
        "subscription_resyncs routing_revisions audit resets quota_events routing_history reports usage routing_versions routing_files",
        "SELECT INSERT",
    )
    grant(
        hub,
        "public",
        """roles principals policies artifacts releases machines nodes
        subscriptions subscription_profiles hosts instances monitor_settings routing_sources routing_plans
        routing_links tasks incidents transfer_steps upgrades""",
        "SELECT INSERT UPDATE",
    )
    grant(
        hub,
        "public",
        "node_groups node_group_members routing_drafts sessions locks metric_1h archive_cursors file_transfers command_keys live_events display_grants",
        "SELECT INSERT UPDATE DELETE",
    )
    grant(
        hub,
        "public",
        " ".join(
            name + "_id_seq"
            for name in (
                "node_groups audit artifacts releases tasks machines nodes subscriptions reports resets upgrades "
                "live_events routing_sources routing_history routing_plans routing_links"
            ).split()
        ),
        "USAGE",
    )
    grant(hub, "public", "service_order_revision", "EXECUTE")
    grant(hub, "public.subscription_resyncs", "requested_at", "UPDATE")
    grant(hub, "public.routing_history", "status sha details", "UPDATE")
    grant(hub, "portal", "brand_versions publications operations security_events", "SELECT INSERT")
    grant(hub, "portal", "products plans skus", "SELECT INSERT UPDATE DELETE")
    grant(hub, "portal", "customer_directory session_control", "SELECT")
    grant(hub, "portal.customer_directory", "frozen revision", "UPDATE")
    grant(hub, "portal.session_control", "revoked", "UPDATE")
    grant(runtime, "portal", "live_site live_catalog live_methods customers sessions", "SELECT")
    grant(runtime, "portal.customers", "id email password_phc locale", "INSERT")
    grant(runtime, "portal.sessions", "id customer_id digest device expires_at shop_proof", "INSERT")
    grant(
        runtime,
        "portal.customers",
        "nickname locale timezone password_phc verified revision seed enrolled pending_until last_step",
        "UPDATE",
    )
    grant(runtime, "portal.sessions", "last_seen revoked", "UPDATE")
    grant(runtime, "portal", "recovery_codes", "SELECT INSERT DELETE")
    grant(runtime, "portal", "challenges rate_limits", "SELECT INSERT UPDATE DELETE")
    grant(runtime, "portal", "security_events", "SELECT INSERT")
    grant(runtime, "portal", "shop_read shop_write service_center inbox", "EXECUTE")
    grant(hook, "portal", "hook_channel record_hook record_bank_debit", "EXECUTE")
    grant(settlement, "portal", "claim_payment finish_payment bank_debit_seen", "EXECUTE")
    grant(
        delivery, "portal", "claim_delivery deliver report_delivery_failure remind_services", "EXECUTE"
    )
    grant(
        hub,
        "portal",
        "unmatched_transfers shop_admin managed_resource check_binding customer_ops",
        "EXECUTE",
    )
    for role in MIGRATORS:
        grant(role, "database", "target", "CONNECT")
    for owner, schema in OWNERS.items():
        grant(owner, "schema", "public portal", "USAGE")
        grant(owner, "schema", schema, "CREATE")
    grant("hub_owner", "portal", "suspended_services", "SELECT")
    grant(
        "portal_owner",
        "public",
        "service_usage service_change service_role supply_service commerce_authorized",
        "EXECUTE",
    )
    return grants


# Use effective privilege checks, including PUBLIC, column and inherited rights.
MATRIX = """
WITH namespaces AS (
 SELECT oid,nspname FROM pg_namespace WHERE nspname IN ('public','portal','hub_bootstrap')
), objects AS (
 SELECT c.oid,relkind,nspname||'.'||relname AS name FROM pg_class c
 JOIN namespaces n ON c.relnamespace=n.oid WHERE relkind IN ('r','v','S')
), rights AS (
 SELECT 'database.target',p,has_database_privilege(current_database(),p)
 FROM unnest(ARRAY['CONNECT','CREATE','TEMP']) p
 UNION ALL SELECT 'schema.'||nspname,p,has_schema_privilege(oid,p)
 FROM namespaces CROSS JOIN unnest(ARRAY['USAGE','CREATE']) p
 UNION ALL SELECT name,p,has_table_privilege(oid,p)
 FROM objects CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER','MAINTAIN']) p
 WHERE relkind<>'S'
 UNION ALL SELECT name,p,has_sequence_privilege(oid,p)
 FROM objects CROSS JOIN unnest(ARRAY['SELECT','USAGE','UPDATE']) p WHERE relkind='S'
 UNION ALL SELECT name||'.'||attname,p,has_column_privilege(c.oid,attnum,p)
 FROM objects c JOIN pg_attribute ON attrelid=c.oid
 CROSS JOIN unnest(ARRAY['SELECT','INSERT','UPDATE','REFERENCES']) p
 WHERE relkind<>'S' AND attnum>0 AND NOT attisdropped
 UNION ALL SELECT nspname||'.'||proname,'EXECUTE',has_function_privilege(f.oid,'EXECUTE')
 FROM pg_proc f JOIN namespaces n ON n.oid=f.pronamespace
)
SELECT * FROM rights
"""


def matrix(sql):
    grants = allowed()
    totals = [0, 0]
    for role in (*ROLES, *OWNERS, *MIGRATORS):
        expected = {
            (obj, right) for (user, obj), rights in grants.items() if role == user for right in rights
        }
        seen = set()
        # Fresh installations deliberately deny direct logins for these four roles.
        rows = sql(MATRIX, role) if role in ROLES else sql("SET ROLE " + role + ";" + MATRIX)
        for line in rows.splitlines():
            obj, right, actual = line.split("|")
            inherited = obj.count(".") == 2 and (obj.rsplit(".", 1)[0], right) in expected
            owned = role in OWNERS and obj.startswith(OWNERS[role] + ".")
            permitted = owned or inherited or (obj, right) in expected
            assert actual == ("t" if permitted else "f"), (role, obj, right, actual)
            totals[permitted] += 1
            seen.add((obj, right))
        assert not expected - seen, (role, expected - seen)
        if role == ROLES[-1]:
            print("PASS five-role ACL matrix", totals[1], "allow", totals[0], "deny")
    identities = (*ROLES, *MIGRATORS, *OWNERS)
    names = ",".join("'" + role + "'" for role in identities)
    rows = sql(f"""SELECT a.rolname,b.rolname,pg_has_role(a.oid,b.oid,'SET'),a.rolcanlogin
        FROM pg_roles a CROSS JOIN pg_roles b WHERE a.rolname IN ({names}) AND b.rolname IN ({names})""")
    assert len(rows.splitlines()) == len(identities) ** 2
    for line in rows.splitlines():
        actor, target, can_set, login = line.split("|")
        assert (login == "t") == (actor in ROLES)
        permitted = actor == target or MIGRATORS.get(actor) == target
        assert (can_set == "t") == permitted, (actor, target)
        totals[permitted] += 1
    print("PASS nine-role ACL and membership matrix", totals[1], "allow", totals[0], "deny")
