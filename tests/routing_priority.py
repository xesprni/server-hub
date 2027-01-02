"""The only deliberate first-match changes from the reference template."""

RELAYS = (
    "mask.icloud.com",
    "mask-h2.icloud.com",
    "mask-api.icloud.com",
    "apple-relay.cloudflare.com",
    "apple-relay.fastly-edge.com",
    "cp4.cloudflare.com",
    "apple-relay.apple.com",
)


def pairs():
    for host in RELAYS:
        yield "DOMAIN," + host, "Apple"
    yield "DOMAIN-SUFFIX,browserleaks.com", "默认代理"


def ordered_reference(lines):
    lines = lines[:]
    for condition, target in pairs():
        general = condition + "," + target
        i = lines.index(general)
        specific = f"AND,((NETWORK,udp),({condition})),REJECT"
        assert lines[i + 1] == specific
        lines[i : i + 2] = [specific, general]
    return lines


def verify_order(lines):
    assert lines[0] == "DOMAIN-KEYWORD,stun,REJECT"
    assert lines[1] == "AND,((NETWORK,udp),(DST-PORT,3478)),REJECT"
    for n in range(2, 16, 2):
        assert (
            lines[n]
            == "AND,((NETWORK,udp),(" + lines[n + 1].rsplit(",", 1)[0] + ")),REJECT"
        )
    assert lines[16].startswith("RULE-SET,site-category-ads-all,")
    for i, (cond, target) in enumerate(pairs()):
        pos = lines.index(f"AND,((NETWORK,udp),({cond})),REJECT")
        assert pos == (17 + 2 * i if i < 7 else 42)
        assert lines[pos + 1] == cond + "," + target
    assert "(DOMAIN-SUFFIX,browserleaks.com)" in lines[31] and lines[31].endswith(
        ",REJECT"
    )
    assert lines[33] == "AND,((NETWORK,udp),(DST-PORT,443)),REJECT"
    print("PASS eight UDP exceptions, earlier guards and QUIC/443 precedence")
