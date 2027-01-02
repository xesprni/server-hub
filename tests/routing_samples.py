"""Controlled local Git snapshots for an isolated lab binary, never a real repository."""

import hashlib
import io
import json
import os
import tarfile
import time
from pathlib import Path

from isolated import local_pg
from lab import prefix, req, role

local_pg()
base = Path(os.environ["ROUTING_LAB_SOURCE"]).resolve(strict=True)
assert base.name == "fixtures" and __debug__
team = prefix + "g"
member = role("author", ["routing", "routing-sources", "subscriptions"], [team])
outsider = role("other", ["routing", "routing-sources", "subscriptions"], [prefix])
root = base / "fixture"
root.mkdir(exist_ok=True)


def write(name, revision):
    directory = root / name
    directory.mkdir(exist_ok=True)
    sha = hashlib.sha1((prefix + name + revision).encode()).hexdigest()
    tree = hashlib.sha1(sha.encode()).hexdigest()
    rows = []
    data = {
        "same.list": f"DOMAIN-SUFFIX,example.org\nDOMAIN,{name}.invalid\n",
        "old.list": "DOMAIN,renamed.invalid\n",
        "removed.list": "DOMAIN,deleted.invalid\n",
    }
    if name == "native-input":
        data = {
            "same.list": "# empty\n"
            if revision == "vacant"
            else f"full:{revision}.example\n",
            "keep": "full:unchanged.example\n",
        }
    if name in {"one", "two", "three"}:
        data["same.list"] = (
            "DOMAIN-SUFFIX,example.org\n"
            f"DOMAIN,{name}.invalid\nDOMAIN,{name}-tail.invalid\n"
        )
        data["shared.list"] = "DOMAIN,common.example\n"
    if revision == "next":
        data["same.list"] += "DOMAIN,new.invalid\n"
        data["moved.list"] = data.pop("old.list")
        del data["removed.list"]
        data["fresh.list"] = "DOMAIN,added.invalid\n"
    elif revision == "bad":
        data["same.list"] = "RULE-SET,https://invalid.example/x\n"
    elif revision == "traversal":
        data["../bad.list"] = "DOMAIN,evil.invalid\n"
    elif revision == "cycle":
        data = {"a": "include:b\n", "b": "include:a\n"}
    with tarfile.open(directory / "archive.gz", "w:gz") as archive:
        for key, body in data.items():
            buf = body.encode()
            file = tarfile.TarInfo(name + "-" + sha + "/rules/" + key)
            file.size = len(buf)
            archive.addfile(file, io.BytesIO(buf))
            blob = hashlib.sha1(f"blob {len(buf)}\0".encode() + buf).hexdigest()
            rows.append(
                {
                    "mode": "100644",
                    "type": "blob",
                    "size": len(buf),
                    "path": key,
                    "sha": "0" * 40 if revision == "corrupt" else blob,
                }
            )
    (directory / "commit.json").write_text(json.dumps({"sha": sha, "tree": tree}))
    (directory / "tree.json").write_text(
        json.dumps({"tree": rows, "sha": tree, "truncated": False})
    )
    return sha


def poll(fn):
    for _ in range(200):
        r = fn()
        if r["state"] != "syncing":
            return r
        time.sleep(0.05)
    raise RuntimeError("sync timeout")


def create(name, rev="base", key=member, commit=True):
    sha = write(name, rev)
    config = {
        "name": prefix + name,
        "origin": {
            "repo": "fixture/" + name,
            "path": "rules",
            "reference": "main",
            "adapter": "v2fly"
            if rev == "cycle" or name == "native-input"
            else "classical",
        },
        "intervalHours": 6,
        "group": team,
    }
    res = req("/routing/sources/validate", config, key)
    validation = res["id"]
    status = poll(lambda: req("/routing/validation/" + str(validation), key=key))
    if not commit:
        assert status["state"] == "failed"
        print("PASS rejected", rev)
        return
    assert status["summary"]["commit"] == sha
    return req("/routing/sources", {"validation": validation}, key)


def lookup(s):
    return next(
        x for x in req("/routing/sources", key=member)["items"] if x["id"] == s["id"]
    )


def change(s, data, path="", expected=200, proof=None):
    url = f"/routing/sources/{s['id']}"
    preview = req(url + "/impact", {}, member)
    return req(
        url + path,
        dict(
            confirmed=True,
            proof=proof or preview["proof"],
            revision=s["revision"],
            **data,
        ),
        member,
        "POST" if path else "PATCH",
        expected,
    )


def sync(s):
    req(f"/routing/sources/{s['id']}/sync", {}, member)
    return poll(lambda: lookup(s))


def rename(s):
    settings = {
        "name": s["name"] + "2",
        "group": team,
        "origin": s["origin"],
        "intervalHours": 0,
    }
    test = req("/routing/sources/validate", settings, member)
    report = poll(lambda: req("/routing/validation/" + str(test["id"]), key=member))
    assert report["state"] == "ready"
    change(s, {"validation": test["id"]})
    return lookup(s)


def bind(s, target):
    return {
        "id": s["id"],
        "items": [{"path": "same.list", "target": target, "enabled": True}],
    }


def preview(p):
    return req("/routing/preview", {**p, "kind": "plan"}, member)
