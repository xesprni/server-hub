"""Test the deployment boundary without reading rendered credentials."""

import re


def verify_shop(root):
    compose = (root / "deploy/compose.yaml").read_text()
    sections = {
        k: v for k, v in re.findall(r"^  ([a-z-]+):\n((?:    .*\n)+)", compose, re.M)
    }
    for name, role, required, forbidden in [
        (
            "portal-api",
            "portal_runtime",
            ["PORTAL_KEY"],
            [
                "PAYMENT_KEYS",
                "HOOK_KEYS",
                "FULFILL_KEY",
                "HOOK_KEY",
                "SETTLEMENT_KEY",
            ],
        ),
        (
            "settlement",
            "portal_settlement",
            ["PAYMENT_KEYS"],
            ["HOOK_KEYS", "PORTAL_KEY", "FULFILL_KEY"],
        ),
        (
            "payment-hook",
            "portal_hook",
            ["HOOK_KEYS"],
            ["PAYMENT_KEYS", "PORTAL_KEY", "SETTLEMENT_KEY", "FULFILL_KEY"],
        ),
        (
            "delivery",
            "hub_fulfill",
            ["FULFILL_KEY"],
            ["PORTAL_KEY", "HOOK_KEYS", "PAYMENT_KEYS", "SETTLEMENT_KEY"],
        ),
    ]:
        section = sections[name]
        assert "postgres://" + role + ":" in section, name
        assert all(key in section for key in required), name
        assert all(key not in section for key in forbidden), name
        assert "volumes:" not in section and "P2_SANDBOX" not in section
    assert "SUBSCRIPTION_ORIGIN" in sections["portal-api"]
    for folder in ["console", "portal"]:
        assert (
            "compatibility_flags" not in (root / folder / "wrangler.toml").read_text()
        )
    edge = (root / "portal/edge.js").read_text()
    assert "webhooks" not in edge and "commerce/" not in edge
    assert '"idempotency-key"' in edge
    grants = (root / "deploy/portal-grants.sql").read_text()
    for line in grants.split(";"):
        if "GRANT" in line and "portal_runtime" in line:
            assert not re.search(
                r"wallet_|payment_|fulfillment_|receipts|shop_admin|record_hook|claim_|finish_|deliver\(",
                line,
            )
    migrations = root / "portal-api/migrations"
    for migration in migrations.glob("*.sql"):
        functions = re.split(r"CREATE (?:OR REPLACE )?FUNCTION ", migration.read_text())
        for func in functions[1:]:
            if "SECURITY DEFINER" in func:
                assert (
                    "SET search_path=pg_catalog,portal,pg_temp"
                    in func.split("AS $$")[0]
                ), migration
    assert (
        "debug_assertions"
        in (root / "portal-api/src/payments/integration/mod.rs").read_text()
    )
    print(
        "PASS shop roles, isolated listeners, projection grants and definer search paths"
    )
