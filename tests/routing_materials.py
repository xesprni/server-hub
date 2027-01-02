"""Synthetic, non-routable entries in a disposable PG. No upstream reads."""

import hashlib
import json
import os
from urllib.parse import urlencode

from isolated import local_pg

PIN = hashlib.sha1(b"server-hub unit input, not an upstream commit").hexdigest()
GEO = f"MetaCubeX/meta-rules-dat@{PIN}/geo/"
CN = "geosite/classical/cn.list"
MS = "geosite/classical/microsoft.list"
PROXY = "resouces/proxy.txt"
PARTIAL = [
    GEO + MS,
    GEO + "dns/" + CN,
    GEO + "absent.list",
    GEO + "geosite/classical/empty.list",
    GEO + "geosite/classical/not-found.list",
]
FULL = [
    GEO + key
    for key in (
        MS,
        CN,
        "dns/" + CN,
        "geosite/classical/geolocation-!cn.list",
        "geoip/classical/cn.list",
        "geoip/classical/google.list",
        "geoip/classical/facebook.list",
    )
]
FULL += [f"Loyalsoldier/geoip@{PIN}/text/{k}.txt" for k in ("telegram", "twitter")]
FULL += [f"MetaCubeX/meta-rules-dat@{PIN}/{PROXY}"]


def settings(permissions):
    # Only the local debug fixture can ever be synced during this test.
    return {
        "ROUTING_ALLOWED_REPOS": "fixture/fast,fixture/slow,fixture/native-input",
        "ROUTING_DISTRIBUTABLE_INPUTS": ",".join(permissions),
    }


def install(sql, req):
    local_pg()
    assert __debug__ and os.environ["LAB_DB"].startswith("hub-lab-layer-p1-")
    items = req("/routing/sources")["items"]
    assert len(items) == 20 and all(s["summary"]["referenceOnly"] for s in items)
    assert all(PIN != s["origin"]["reference"] for s in items)
    for i in range(len(items)):
        s = items[i]
        sha = hashlib.sha256(f"{PIN}-{i}".encode()).hexdigest()
        live = s["origin"]["adapter"] == "routeviews"
        origin = dict(s["origin"], reference="live" if live else PIN)
        spec = json.dumps(origin)
        assert "'" not in spec and s["id"] == i + 1
        sql(f"""BEGIN;
        INSERT INTO routing_versions(sha,tree,created,summary)
        SELECT '{sha}','{PIN}',extract(epoch FROM date_trunc('day',now())-interval '2 days')::bigint,
          (summary-'referenceOnly') || jsonb_build_object('commit','{sha if live else PIN}','origin','{spec}'::jsonb,'verifiedFiles',1)
        FROM routing_versions WHERE sha='{s["version"]}';
        INSERT INTO routing_files(sha,path,search,payload,digest,client,kind,format,reason,entries,body)
        SELECT '{sha}',path,search,line,encode(sha256(line::bytea),'hex'),client,kind,'classical','',1,line
        FROM (SELECT path,search,client,kind,
            CASE WHEN kind='geoip' OR path LIKE 'text/%' THEN 'IP-CIDR,192.0.2.0/24'
            ELSE 'DOMAIN,' || md5(path) || '.invalid' END AS line
            FROM routing_files WHERE sha='{s["version"]}') AS rows;
        UPDATE routing_sources SET active='{sha}',revision=revision+1,enabled=true,
            name='private-operator-{i}',spec='{spec}',synced=extract(epoch from now())::bigint WHERE id={i + 1};
        COMMIT;""")
    # Simulate existing operator inputs independently of fresh defaults.
    for path, adapter, keys in [("geo", "meta", [CN, MS]), (PROXY, "domains", [PROXY])]:
        spec = json.dumps(
            {
                "repo": "MetaCubeX/meta-rules-dat",
                "reference": PIN,
                "path": path,
                "adapter": adapter,
            }
        )
        version = hashlib.sha256((PIN + path).encode()).hexdigest()
        sql(f"""BEGIN;
        INSERT INTO routing_versions(sha,tree,created,summary) SELECT '{version}','{PIN}',created,jsonb_set(summary,'{{origin}}','{spec}')
        FROM routing_versions WHERE sha=(SELECT active FROM routing_sources WHERE id=1);
        INSERT INTO routing_sources(name,grp,actor,spec,revision,draft,deleted,enabled,active,checked,synced,hours,running,started,error)
        VALUES('private-operator-{adapter}','*','fixture','{spec}',1,false,false,true,'{version}',0,1,0,0,0,'');
        INSERT INTO routing_files(sha,path,search,payload,digest,client,kind,format,reason,entries,body)
        SELECT '{version}',f,lower(f),'DOMAIN,test.invalid',repeat('0',64),'mihomo','geosite','classical','',1,'DOMAIN,test.invalid'
        FROM jsonb_array_elements_text('{json.dumps(keys)}') f;
        COMMIT;""")
    sql("""INSERT INTO routing_files(sha,path,search,payload,digest,client,kind,format,reason,entries,body)
        SELECT active,'geosite/classical/empty.list','empty','',repeat('0',64),'mihomo','geosite','classical','',0,''
        FROM routing_sources WHERE id=21;
        INSERT INTO routing_files(sha,path,search,payload,digest,client,kind,format,reason,entries,body)
        SELECT active,'private','private','DOMAIN,a.invalid',repeat('a',64),'mihomo','services','classical','',1,'DOMAIN,a.invalid' FROM routing_sources WHERE id=1""")
    return sql(
        "SELECT to_char(to_timestamp(created) AT TIME ZONE 'UTC','YYYY-MM-DD') FROM routing_versions v JOIN routing_sources s ON v.sha=s.active WHERE s.id=1"
    )


def catalog(req, source, role):
    resp = req("/routing/catalog?" + urlencode({"source_id": source, "binding": role}))
    assert resp["total"] == len(resp["items"])
    return {f["path"] for f in resp["items"]}


def change(req, s, fields, status=200):
    url = f"/routing/sources/{s['id']}"
    impact = req(url + "/impact", {})
    return req(
        url,
        dict(fields, confirmed=True, proof=impact["proof"], revision=s["revision"]),
        method="PATCH",
        status=status,
    )


def issue(req, plan, fmt, subscription=None):
    plan["enabled"] = True
    if subscription:
        plan["spec"]["groupSubscription"] = subscription
    preview = req("/routing/preview", dict(plan, kind="plan"))
    assert preview["valid"], preview["health"]["state"]
    saved = req(
        "/routing/plans/" + str(plan["id"]),
        dict(plan, versions=preview["versions"], groupProof=preview.get("groupProof")),
        method="PATCH",
    )
    return link(req, saved, fmt, subscription)


def link(req, plan, fmt, subscription=None):
    body = {
        "plan": plan["id"],
        "name": "fixture-" + fmt,
        "kind": "merged" if subscription else "rules",
        "subscription": subscription,
        "format": fmt,
    }
    preview = req("/routing/preview", body)
    assert preview["valid"]
    signed = req(
        "/routing/links",
        dict(
            body,
            confirmed=True,
            versions=preview["versions"],
            groupProof=preview.get("groupProof"),
            review=preview.get("deliveryProof"),
            planRevision=plan["revision"],
        ),
    )
    return signed["link"]
