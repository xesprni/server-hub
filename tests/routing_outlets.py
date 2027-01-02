"""Independent first-selection checks for the default Mihomo fixtures."""

import re


def reference_groups(groups):
    # Limit comparison exceptions to redundant first selections and two
    # historical static exits. Preserve the native empty-match policy.
    for g in groups:
        if "default-selected" in g:
            assert g.pop("default-selected") == g["proxies"][0]
        if g["name"] in ("全部节点", "其他地区"):
            assert g.pop("proxies") == ["REJECT"]
    return groups


def first_selections(doc, preview=None):
    names = sorted(n["name"] for n in doc["proxies"])
    assert names
    groups = doc["proxy-groups"]
    assert len(groups) == 19 and all("default-selected" not in g for g in groups)
    choices = {}
    for g in groups:
        rows = list(g.get("proxies", []))
        if g.get("include-all"):
            assert not rows and g["empty-fallback"] == "REJECT"
            rows.extend(
                n
                for n in names
                if re.search(g["filter"], n)
                and not ("exclude-filter" in g and re.search(g["exclude-filter"], n))
            )
            if not rows:
                rows = [g["empty-fallback"]]
        assert rows
        choices[g["name"]] = rows
    if preview:
        assert choices == {g["name"]: g["ordered"] for g in preview["groups"]}
    assert choices["全部节点"] == names
    assert choices["其他地区"] == ([n for n in names if "DE" in n] or ["REJECT"])
    for start in ("默认代理", "OpenAI", "Google"):
        trail = []
        selected = start
        while selected in choices:
            assert selected not in trail
            trail.append(selected)
            selected = choices[selected][0]
        assert trail[-1] == "全部节点" and selected == names[0]
    print("PASS first selections through nested groups", len(names), "eligible nodes")
