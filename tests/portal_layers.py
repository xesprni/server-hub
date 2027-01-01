"""Keep the storefront extensible without importing the operator application."""

import json
import re


def verify_portal(root):
    ui = root / "portal"
    directories = sorted(p.parent for p in (ui / "locales").glob("*/meta.json"))
    languages = {p.name for p in directories}
    assert {"en", "zh-CN", "zh-TW"} <= languages
    assert {"ja", "ko", "ru"} <= languages
    reference = {}
    for directory in directories:
        meta = json.loads((directory / "meta.json").read_text())
        assert meta["tag"] == directory.name
        assert meta["dir"] in ("ltr", "rtl")
        assert set(meta["fallback"]) <= languages - {directory.name}
        assert len(meta["fallback"]) == len(set(meta["fallback"]))
        for key in ("name", "english", "short", "region"):
            assert meta[key]
        namespaces = {}
        for package in directory.glob("*.json"):
            if package.stem != "meta":
                data = json.loads(package.read_text())
                assert all(isinstance(v, str) and v.strip() for v in data.values())
                namespaces[package.stem] = set(data)
                # Verify all fallback keys exist on each loaded language.
                if package.stem == "common":
                    assert {
                        "SESSION_EXPIRED",
                        "STALE",
                        "INSUFFICIENT_FUNDS",
                        "UNAVAILABLE",
                    } <= set(data)
        assert {
            "common",
            "home",
            "catalog",
            "auth",
            "account",
            "shop",
            "inbox",
        } <= namespaces.keys()
        for key, fields in namespaces.items():
            if key != "common":
                assert not fields.intersection(namespaces["common"]), (
                    key,
                    fields.intersection(namespaces["common"]),
                )
        if reference:
            assert reference == namespaces, directory.name
        reference = namespaces

    seed = (root / "portal-api/migrations/0001_site.sql").read_text()
    brand = json.loads(seed.split("'setup', '", 1)[1].split("') RETURNING", 1)[0])
    for directory in (
        "portal/src",
        "portal/locales",
        "portal-api/src",
        "hub-api/src/commerce",
        "console/src/commerce",
    ):
        for path in (root / directory).rglob("*"):
            if not path.is_file():
                continue
            text = path.read_text()
            assert (
                brand["name"] not in text and brand["slogans"]["zh-CN"] not in text
            ), path
            if path.suffix == ".css" and directory == "portal/src":
                assert not re.search(
                    r"\b(?:left|right|top|bottom)\s*:|text-align\s*:\s*(?:left|right)\b",
                    text,
                ), path
            if path.suffix in {".tsx", ".ts", ".css"}:
                assert len(text.splitlines()) <= 350, path
    print("PASS locale metadata, namespaces, editable brand and logical layout")
