"""Mutable bindings on disposable, fully populated indexes only."""

import copy
import os
from urllib.parse import urlencode

from isolated import local_pg


def exercise(sql, lab):
    local_pg()
    assert __debug__ and os.environ["LAB_DB"].startswith("hub-lab-layer-p1-")
    req = lab.req
    main = req("/routing/plans")[0]
    rows = req("/routing/sources")["items"]
    community = rows[0]["id"]

    def inspect(src, path):
        return req("/routing/files?" + urlencode({"source_id": src, "path": path}))

    def preview(p):
        return req("/routing/preview", dict(p, kind="plan"))

    for sel in main["spec"]["sources"]:
        for b in sel["items"]:
            if b["path"].startswith("dns/"):
                path = b["path"]
                assert (
                    inspect(sel["id"], path)["sha256"]
                    == inspect(sel["id"], path[4:])["sha256"]
                )
    old = copy.deepcopy(main)
    d = old["spec"]["distribution"]
    d["extra"] = {a: x["path"] for a, x in d["extra"].items()}
    assert preview(old)["valid"]
    # Simulate a second independently named source using the same immutable
    # version. A UI validation would otherwise fetch the identical Git tree.
    clone = int(
        sql(f"""INSERT INTO routing_sources(name,grp,actor,spec,revision,draft,deleted,enabled,active,checked,synced,hours,running,started,error)
    SELECT 'lab clone',grp,actor,spec,revision,draft,deleted,enabled,active,checked,synced,hours,running,started,error
    FROM routing_sources WHERE id={community} RETURNING id""")
    )
    plan = copy.deepcopy(main)
    x = plan["spec"]
    x["sources"].append({"id": clone, "items": []})
    d = x["distribution"]
    path = "local/sites/apple"
    pin = inspect(clone, path)["sha256"]
    d["extra"]["extra-clone"] = {"sourceId": clone, "path": path, "pin": pin}
    result = preview(plan)
    assert result["valid"]
    parts = {r["name"]: r for r in result["policy"]["sets"]}
    assert (
        parts["extra-clone"]["source"] == clone
        and parts["site-apple"]["source"] == community
    )
    d["extra"]["extra-clone"]["pin"] = "c" * 64
    blocked = preview(plan)
    assert not blocked["valid"] and not blocked["health"]["formats"]
    del d["extra"]["extra-clone"]
    x["sources"].pop()
    sql(f"DELETE FROM routing_sources WHERE id={clone} AND name='lab clone'")
    assert preview(plan)["valid"]
    target = next(s for s in rows if s["origin"]["path"] == "china46.txt")
    assert target["state"] == "ready"

    def replace(alias, id, path):
        prev = next(k for k, v in d["aliases"].items() if v == alias)
        del d["aliases"][prev]
        d["aliases"][path] = alias
        sel = next(
            s for s in x["sources"] if any(i["path"] == prev for i in s["items"])
        )
        item = next(i for i in sel["items"] if i["path"] == prev)
        sel["items"].remove(item)
        if not sel["items"] and sel["id"] != id:
            x["sources"].remove(sel)
        dest = next((s for s in x["sources"] if s["id"] == id), None)
        if not dest:
            dest = {"id": id, "items": []}
            x["sources"].append(dest)
        dest["items"].append(dict(item, path=path, pin=inspect(id, path)["sha256"]))
        for v in [x["policy"][k] for k in ["order", "direct", "reject"]] + [
            d["noResolve"]
        ]:
            if prev in v:
                v[v.index(prev)] = path

    replace("ip-cn", target["id"], target["origin"]["path"])
    replace("ip-google", community, "google")
    result = preview(plan)
    assert result["valid"]
    rules = "\n".join(result["policy"]["rules"])
    assert (
        "RULE-SET,ip-cn,DIRECT\n" in rules and "RULE-SET,ip-cn,no-resolve" not in rules
    )
    assert (
        "RULE-SET,ip-google,Google\n" in rules
        and "RULE-SET,ip-google,no-resolve" not in rules
    )
    assert "RULE-SET,ip-private,DIRECT,no-resolve" in rules
    print(
        "PASS legacy, same-type extra-only source, duplicate path, pin, removal, DNS views and real CIDR/domain replacement"
    )
