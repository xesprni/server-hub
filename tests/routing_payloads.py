"""Compare client conditions against the physical, immutable inputs in the lab."""

import ipaddress
import json
import re
from hashlib import sha256
from routing_native_index import expand_index

import yaml

BANNED = re.compile(
    r"proxy-routing|meta-rules-dat|geolite|blackmatrix7|loyalsoldier|IP-ASN,|\.mmdb",
    re.I,
)


def assert_header(body):
    assert "# Server Hub" in body and not BANNED.search(body)
    assert re.search(
        r"# Modified by Server Hub on \d{4}-\d\d-\d\d .* \(UTC snapshot\)", body
    )


def native(sql):
    # Source ID is part of the key. A DNS projection reads its underlying
    # list, not a separate file. Leave unrelated or historical versions out.
    records = sql("""SELECT json_build_array(s.id,f.path,f.payload,f.body,v.summary->>'commit') FROM routing_sources s
       JOIN routing_files f ON s.active=f.sha JOIN routing_versions v ON s.active=v.sha
       ORDER BY s.id,f.path""")
    rows = {}
    community = {}
    for line in records.splitlines():
        source, path, raw, body, rev = json.loads(line)
        lines = raw.splitlines()
        rows[source, path] = lines
        if source == 1 and "/" not in path:
            community[path] = body
        if path.startswith("asn/"):
            assert sha256(body.encode()).hexdigest() == rev
            nets = list(map(ipaddress.ip_network, json.loads(body)))
            collapsed = [
                net
                for version in (4, 6)
                for net in ipaddress.collapse_addresses(
                    n for n in nets if n.version == version
                )
            ]
            assert lines and set(lines) == {
                ("IP-CIDR," if n.version == 4 else "IP-CIDR6,") + str(n)
                for n in collapsed
            }
        elif path == "china46.txt":
            assert [ipaddress.ip_network(x.split(",")[1]) for x in lines] == list(
                map(ipaddress.ip_network, body.splitlines())
            )
        elif path == "accelerated-domains.china.conf":
            assert lines == [
                "DOMAIN-SUFFIX," + l.split("/")[1].lower()
                for l in body.splitlines()
                if l.startswith("server=/")
            ]
    index = list(expand_index(community))
    assert len(index) == 1563 and sum(len(row) - 3 for row in index) == 1843
    assert all(len(rows[1, name]) == int(count) for name, count, *rest in index)
    assert len(rows) == 3183 + 19 and len(rows[1, "local/networks/special-use"]) == 28
    assert len(rows[1, "local/sites/steam@cn"]) == 19
    print(
        "PASS physical inputs",
        len(rows),
        "and independent BGP, DNS and CIDR conversions",
    )
    return rows


def observed(rows):
    return next(v for (sid, p), v in rows.items() if p == "asn/399358")


def expected(spec, rows):
    d = spec["distribution"]
    items = {x["path"]: s["id"] for s in spec["sources"] for x in s["items"]}
    parts = {k: (items[path], path) for path, k in d["aliases"].items()}
    parts.update({k: (x["sourceId"], x["path"]) for k, x in d["extra"].items()})
    for alias, (sid, path) in parts.items():
        root = path.removeprefix("dns/")
        actual = rows[sid, root]
        addons = [x for x in d["combine"].get(alias, []) if not x.get("inline")]
        if addons:
            actual = list(
                dict.fromkeys(
                    actual
                    + [line for x in addons for line in rows[x["sourceId"], x["path"]]]
                )
            )
        if root == "cn":
            actual = [x for x in actual if x != "DOMAIN-SUFFIX,browserleaks.com"]
        if path.startswith("dns/"):
            actual = [
                x[7:] if x.startswith("DOMAIN,") else "+." + x[14:]
                for x in actual
                if x.startswith(("DOMAIN,", "DOMAIN-SUFFIX,"))
            ]
        yield alias, actual


def check_payloads(plan, rows, payloads, counts):
    mi = plan["spec"]["client"] == "mihomo"
    assert set(counts) == set(payloads)
    for alias, raw in expected(plan["spec"], rows):
        body = payloads[alias]
        assert_header(body)
        assert ("IANA" in body) == (alias == "ip-private")
        assert ("RIPE NCC" in body) == (alias == "ip-cn")
        assert ("University of Oregon" in body) == (
            alias.startswith("ip-") and alias != "ip-private"
        )
        if alias == "ip-cn":
            assert all(
                s in body
                for s in (
                    "https://www.ripe.net/ris",
                    "RISwhois",
                    "rrc21",
                    "bgp.potaroo.net",
                    "route-views6",
                    "Yifan Gao",
                    "CC BY 4.0",
                )
            )
        if alias in ("site-cn", "dns-site-cn"):
            assert (
                "accelerated-domains.china.conf" in body
                and "data/cn" in body
                and "browserleaks.com" not in body
            )
        if alias in ("ip-facebook", "ip-google", "ip-twitter", "ip-telegram"):
            assert "RouteViews" in body and "CC BY 4.0" in body
        if mi:
            actual = yaml.load(
                body, Loader=getattr(yaml, "CSafeLoader", yaml.SafeLoader)
            )["payload"]
            assert actual == raw, alias
        else:
            actual = [s for s in body.splitlines() if s and not s.startswith("#")]
            assert "DOMAIN-REGEX," not in body
            want = [
                s.replace("IP-CIDR6,", "IP6-CIDR,", 1)
                + (
                    ",no-resolve"
                    if alias.startswith("ip-") and alias != "ip-cn"
                    else ""
                )
                for s in raw
                if not s.startswith("DOMAIN-REGEX,")
            ]
            if len(want) == len(raw) or alias == "site-geolocation-!cn":
                assert actual == want, alias
            else:
                # Check all unchanged rows in order, allowing only the
                # documented finite/wildcard/AND substitutions for regex.
                it = iter(actual)
                for row in want:
                    for entry in it:
                        if entry == row:
                            break
                        assert entry.startswith(("DOMAIN-WILDCARD,", "AND,(")), alias
                    else:
                        raise AssertionError(alias)
                assert all(x.startswith(("DOMAIN-WILDCARD,", "AND,(")) for x in it)
        assert len(actual) == counts[alias] and actual, alias
    print("PASS all ordered payloads", len(payloads), sum(counts.values()), "rules")
    print("SETS", plan["spec"]["client"], json.dumps(counts, sort_keys=True))
