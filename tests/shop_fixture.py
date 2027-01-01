"""Local non-production fixtures. Synthetic keys only, never printed."""

import base64, secrets, subprocess
from commerce import req, write
from lab import role
from portal_db import sql

pairs = [
    "USDT:TRC20",
    "USDT:ERC20",
    "USDT:Arbitrum",
    "USDT:Polygon",
    "USDC:ERC20",
    "USDC:Polygon",
    "USDC:Arbitrum",
    "BTC:Bitcoin",
    "ETH:Ethereum",
]


def wise_pair():
    def run(args, data=None):
        return subprocess.run(
            ["openssl", *args], input=data, capture_output=True, check=True
        ).stdout

    pem = run(["genrsa", "2048"])
    private = run(["pkcs8", "-topk8", "-nocrypt", "-outform", "DER"], pem)
    public = run(["rsa", "-RSAPublicKey_out", "-outform", "DER"], pem)
    return [base64.b64encode(k).decode() for k in [private, public]]


def configure():
    channels = req("/commerce/channels")
    existing = {c["kind"] for c in channels}
    assert all(c["environment"] in ("sandbox", "internal") for c in channels)
    for name in ["stripe", "wise", "crypto"]:
        if name in existing:
            continue
        key = secrets.token_hex(32)
        secret, verifier = wise_pair() if name == "wise" else (key, key)
        settings = dict(poll_seconds=15)
        if name == "crypto":
            settings.update(pairs=pairs)
        if name == "wise":
            settings.update(
                balance="demo-usd",
                beneficiary="Sample Clearing",
                account="TEST ONLY",
                instructions="Local simulation only",
            )
        payload = dict(
            kind=name,
            environment="sandbox",
            enabled=True,
            expected=0,
            merchant="local-" + name,
            credential=secret,
            verifier=verifier,
            settings=settings,
        )
        write("channels", payload)
        assert not any(k in str(req("/commerce/channels")) for k in [secret, verifier])
        assert (
            sql(
                "SELECT count(*) FROM portal.payment_channels WHERE kind='"
                + name
                + "' AND credential<>hook_secret AND key_id<>''"
            )
            == "1"
        )


def finance_roles():
    return {
        name: role(
            name,
            [
                "commerce.wise.read",
                "commerce.orders.read",
                "commerce.orders.propose",
                "commerce.orders.approve",
                "commerce.orders.reject",
                "commerce.global",
                "commerce.wise.approve",
                "commerce.wise.reject",
                "commerce.wise.propose",
            ],
        )
        for name in ("checker", "maker")
    }


def published_methods():
    from commerce import public

    def methods():
        return public("/site-config")["methods"]

    stripe = next(c for c in req("/commerce/channels") if c["kind"] == "stripe")
    assert set(methods()) == {"stripe", "crypto", "balance", "wise"}
    change = {k: stripe[k] for k in ["merchant", "kind", "environment", "settings"]}
    after = write("channels", dict(change, expected=stripe["version"], enabled=False))
    assert "stripe" not in methods()
    write("channels", dict(change, expected=after["version"], enabled=True))
    assert "stripe" in methods()
    print("PASS public methods track enabled channel revisions without credentials")


def catalog():
    import routing_samples as routing
    from portal_demo import offers

    req("/nodes", dict(name="Test", address="127.0.0.1", port=31213, grp=routing.team))
    source = routing.create("three")
    value = dict(
        group=routing.team,
        name="Sample",
        enabled=True,
        spec=dict(
            mode="manual",
            client="mihomo",
            terminal="Final",
            sources=[routing.bind(source, "DIRECT")],
            rules=[],
        ),
    )
    preview = routing.preview(value)
    assert preview["valid"]
    plan = req(
        "/routing/plans", dict(**value, versions=preview["versions"]), routing.member
    )["id"]
    for product in offers(plan):
        row = write(
            "products", dict(expected=0, product=dict(product, group_code=routing.team))
        )
        write("products/" + row["id"] + "/visibility", dict(expected=1, listed=True))


if __name__ == "__main__":
    import sys

    if sys.argv[1:] == ["catalog"]:
        catalog()
    configure()
    published_methods()
    print("PASS three local channels with ciphertext and write-only secrets")
