"""Physical attribution, signed documents and rebindings on synthetic inputs."""

import hashlib
import re
from urllib.parse import urlsplit

import yaml
from routing_priority import verify_order
from routing_outlets import first_selections
from routing_materials import PIN, PROXY, issue, link


def rebound(lab, subscription):
    req = lab.req
    spec = req("/routing/plans")[0]["spec"]
    dist = spec["distribution"]
    sources = spec["sources"]
    formerly = "local/networks/special-use"
    before = "local/networks/special-use"
    target = "china46.txt"
    community = sources[0]["items"]
    private = next(item for item in community if item["path"] == formerly)
    private["path"] = "private"
    swap = {formerly: "private"}
    for field in [spec["policy"][k] for k in ("order", "direct", "reject")] + [
        dist["noResolve"]
    ]:
        field[:] = [swap.get(p, p) for p in field]
    for old, new in swap.items():
        dist["aliases"][new] = dist["aliases"].pop(old)
    p = {"name": "rebinding fixture", "group": "default", "enabled": True, "spec": spec}
    preview = req("/routing/preview", dict(p, kind="plan"))
    assert preview["valid"]
    saved = req(
        "/routing/plans",
        dict(p, versions=preview["versions"], groupProof=preview["groupProof"]),
    )
    body = get(lab, link(req, saved, "yaml", subscription))
    assert "IANA" not in body and before not in body
    parsed = yaml.safe_load(body)
    assert "RULE-SET,ip-cn,DIRECT" in parsed["rules"]
    providers = parsed["rule-providers"]
    assert "data/private" in get(lab, providers["ip-private"]["url"])
    doc = get(lab, providers["ip-cn"]["url"])
    assert (
        target in doc
        and "Yifan Gao" in doc
        and "GeoLite" not in doc
        and "IANA" not in doc
    )
    print(
        "PASS rebind removes earlier IANA and GeoIP paths from merged output and children"
    )


def manual(req, sid, path, client="mihomo"):
    spec = {
        "mode": "manual",
        "client": client,
        "terminal": "Final",
        "sources": [
            {"id": sid, "items": [{"path": path, "enabled": True, "target": "DIRECT"}]}
        ],
    }
    p = {
        "group": "default",
        "name": "fixture-" + client + "-" + str(sid),
        "enabled": True,
        "spec": spec,
    }
    r = req("/routing/preview", dict(p, kind="plan"))
    assert r["valid"]
    return req("/routing/plans", dict(p, versions=r["versions"]))


def get(lab, url):
    if url.startswith("http"):
        assert url.startswith(lab.hub + "/routing/providers/")
        url = urlsplit(url).path
    assert url.startswith("/routing/")
    with lab.urlopen(lab.hub + url, timeout=15) as r:
        body = r.read()
        assert r.status == 200 and "no-store" in r.headers["Cache-Control"]
        assert r.headers["ETag"] == '"' + hashlib.sha256(body).hexdigest() + '"'
    text = body.decode()
    assert "private-operator-" not in text and "proxy-routing" not in text
    return text


def check_documents(lab, date):
    req = lab.req

    def check(url):
        a = get(lab, url)
        assert a == get(lab, url)
        assert "Modified by Server Hub on " + date in a and "UTC snapshot" in a
        return a

    plans = req("/routing/plans")
    assert (
        len(plans[0]["spec"]["proxyGroups"]) == 19
        and len(plans[1]["spec"]["proxyGroups"]) == 24
    )
    nodes = [
        req(
            "/nodes",
            {"name": x, "grp": "default", "address": "127.0.0.1", "port": 32587},
        )["id"]
        for x in ["HK01", "US01", "SG01", "JP01", "TW01", "KR01", "DE01"]
    ]
    sub = req("/subscriptions", {"name": "Endpoints", "nodes": nodes})["id"]
    module = check(issue(req, plans[2], "module"))
    assert (
        module.startswith("#!name=")
        and "IANA" not in module
        and "data/category-ads-all" in module
    )
    assert (
        module.index("#!desc") < module.index("# Server Hub") < module.index("[Rule]")
    )
    wrong = req(
        "/routing/preview",
        {"plan": plans[2]["id"], "kind": "rules", "format": "classical"},
    )
    assert (
        not wrong["valid"]
        and wrong["health"]["state"] == "blocked"
        and wrong["health"]["formats"] == []
    )
    merged = check(issue(req, plans[0], "yaml", sub))
    assert "IANA" in merged and "data/cn" in merged and "meta-rules-dat" not in merged
    mi = yaml.safe_load(merged)
    verify_order(mi["rules"])
    first_selections(mi)
    assert len(mi["rules"]) == 102 and len(mi["rule-providers"]) == 79
    providers = {}
    for name, provider in mi["rule-providers"].items():
        text = check(provider["url"])
        assert yaml.safe_load(text)["payload"]
        assert ("IANA" in text) == (name == "ip-private")
        assert ("https://www.ripe.net/ris" in text) == (name == "ip-cn")
        assert ("University of Oregon" in text) == (
            name.startswith("ip-") and name != "ip-private"
        )
        providers[name] = text
    for name in ["site-cn", "dns-site-cn"]:
        assert (
            "data/cn" in providers[name]
            and "accelerated-domains.china.conf" in providers[name]
        )
        assert "GeoLite" not in providers[name] and "dns/geosite" not in providers[name]
    assert (
        "data/steam" in providers["site-steam@cn"]
        and "SteamCN" not in providers["site-steam@cn"]
    )
    assert "china46.txt" in providers["ip-cn"] and "CC-BY-SA" not in merged
    assert "data/geolocation-!cn" in providers["site-geolocation-!cn"]
    for key in ("ip-google", "ip-twitter", "ip-facebook", "ip-telegram"):
        assert "RouteViews" in providers[key] and "GeoLite" not in providers[key]
    conf = check(issue(req, plans[1], "conf", sub))
    assert "[General]" in conf and "[Proxy Group]" in conf
    rules = conf.split("[Rule]\n")[1].split("\n\n")[0].strip().splitlines()
    assert len(rules) == 93
    urls = set(re.findall(r"https?://[^,)]+", "\n".join(rules)))
    assert len(urls) == 47
    for url in urls:
        assert any(
            line and not line.startswith("#") for line in check(url).splitlines()
        )
    for fmt, client in [("classical", "mihomo"), ("list", "shadowrocket")]:
        p = manual(req, 22, PROXY, client)
        text = check(link(req, p, fmt))
        assert "GPL-3.0" in text and PROXY in text and PIN in text
        for bad in (
            "GeoLite",
            "IANA",
            "CC-BY-SA",
            "GFWList",
            "blackmatrix7",
            "Loyalsoldier",
        ):
            assert bad not in text
        if fmt == "classical":
            assert yaml.safe_load(text)["payload"]
            assert yaml.safe_load(check(link(req, p, "domain")))["payload"]
    print(
        "PASS 79 YAML + 47 LIST children, 102/93 synthetic rules, CONF, sgmodule, independent files, physical labels, dates and stable ETags"
    )
    rebound(lab, sub)
    return urlsplit(mi["rule-providers"]["site-cn"]["url"]).path
