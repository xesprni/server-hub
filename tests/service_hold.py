"""Exercise the billing and node hold against real dual downloads."""

import re
from uuid import uuid4
from service_center import fixture, pull, req, sql, write, Request, HTTPError, urlopen

c, uid, sid, other = fixture()
path = "customers/" + uid


def change(action):
    rev = req("/commerce/" + path)["customer"]["revision"]
    write(path + "/" + action, dict(expected=rev))


def get(service, mode, expected):
    return c.call(
        "/services/" + service + "/links/reveal",
        dict(mode=mode, expected=expected),
        key=str(uuid4()),
    )["url"]


smart = get(sid, "smart", 1)
nodes = get(sid, "nodes", 2)
plain = get(other, "nodes", 1)
child = re.search(r'https?://[^"\s]+/routing/providers/[a-zA-Z0-9_/-]+', pull(smart))[0]
links = [smart, nodes, child]
tags = [urlopen(Request(u), timeout=4).headers.get("etag", "*") for u in links]
rows = req("/commerce/" + path + "/services")
sub = int(next(v["subscription_id"] for v in rows if v["id"] == sid))
node = int(sql(f"SELECT node FROM entitlements WHERE subscription={sub} LIMIT 1"))
normal = req("/subscriptions", {"name": "independent", "nodes": [node]})["id"]


def granted(n):
    return (
        sql(
            f"SELECT EXISTS(SELECT FROM entitlements WHERE subscription={int(n)})",
            "hub_app",
        )
        == "t"
    )


assert granted(normal)
# A recent ACK containing only the id, or the wrong proof, cannot confirm delivery.
for proof in [
    "'{}'::jsonb",
    f"jsonb_build_object('{sub}','wrong')",
    f"jsonb_build_object('{sub}',encode(sha256(convert_to('hub-applied:'||s.id||':'||s.credential,'UTF8')),'hex'))",
]:
    sql(f"""UPDATE nodes n SET kernel_running=true,ack_at=floor(extract(epoch FROM now()))+1,
    applied_ids=ARRAY[s.id],credential_proofs={proof} FROM subscriptions s WHERE s.id={sub} AND n.id={node}""")
    assert (node in req("/subscriptions/" + str(sub))["pending"]) == (
        "sha256" not in proof
    )
write(path + "/pause", dict(service_id=other, expected=2))
change("freeze")
c.call("/inbox", status=401)
assert not granted(sub) and granted(normal)
for u, tag in zip(links, tags):
    try:
        urlopen(Request(u, headers={"If-None-Match": tag}), timeout=4)
    except HTTPError as e:
        assert e.status == 404 and "no-store" in e.headers["Cache-Control"]
    else:
        raise AssertionError("frozen download")
change("unfreeze")
for url in links:
    assert pull(url)
pull(plain, 404)
assert granted(sub) and granted(normal)
for condition in ["quota", "expired", "revoked"]:
    change("freeze")
    if condition == "quota":
        sql(f"""UPDATE subscriptions SET quota=1 WHERE id={sub};
        WITH rec AS (INSERT INTO reports(node,event,at,received,digest)
          VALUES({node},gen_random_uuid()::text,extract(epoch FROM now())::bigint,
          extract(epoch FROM now())::bigint,repeat('a',64)) RETURNING id)
        INSERT INTO usage SELECT id,{sub},1,1 FROM rec;""")
    elif condition == "expired":
        sql(f"UPDATE subscriptions SET quota=0,expires=1 WHERE id={sub}")
    else:
        sql(
            f"UPDATE subscriptions SET expires=extract(epoch FROM now())::bigint+86400 WHERE id={sub}; UPDATE portal.customer_services SET active=false WHERE id='{sid}'"
        )
    change("unfreeze")
    assert not granted(sub) and granted(normal)
    for url in links:
        pull(url, 404)
print(
    "PASS frozen dual modes, provider, cache validators, entitlement and proof checks, independent pause, quota, expiry, revocation and unmanaged subscription"
)
