"""Business dependencies. Rust visibility enforces private access during compilation too."""

import re
from pathlib import Path

PORTAL = {
    "controller": {"i18n"},
    "site": {"i18n"},
    "catalog": {"i18n"},
    "orders": {"controller", "payments"},
    "cart": {"controller"},
    "inbox": {"controller"},
    "wallet": {"controller"},
    "payments": {"controller"},
    "fulfillment": {"controller", "auth"},
    "auth": {"i18n", "site"},
    "account": {"i18n", "auth"},
    "i18n": set(),
}
HUB = {
    "commerce": {"registry", "routing"},
    "routing": {"accounts", "billing"},
    "accounts": set(),
    "hosts": {"accounts"},
    "registry": {"hosts"},
    "billing": {"registry"},
    "monitoring": {"accounts", "hosts"},
    "display": {"hosts", "monitoring"},
    "tasks": {"accounts", "hosts"},
    "release": {"accounts", "hosts", "registry", "tasks"},
    "nodes": {"hosts", "registry", "billing", "release"},
    "probes": {"accounts", "hosts", "registry", "tasks", "release", "monitoring"},
}
AGENT = {
    "policy": set(),
    "files": set(),
    "monitoring": set(),
    "release": {"policy"},
    "discovery": {"policy"},
    "control": {"policy", "discovery", "monitoring", "files", "release"},
}
WORKER = {
    "runtime": set(),
    "archive": {"runtime"},
    "live": {"runtime"},
    "alerts": {"runtime"},
    "sampling": {"runtime", "alerts"},
}
PRIVATE = {
    "repository",
    "entity",
    "service",
    "domain",
    "routes",
    "integration",
    "presenter",
}


def acyclic(edges):
    done = set()

    def visit(node, trail):
        assert node not in trail, "cycle " + " -> ".join(map(str, trail + [node]))
        if node not in done:
            for other in edges[node]:
                visit(other, trail + [node])
            done.add(node)

    for name in edges:
        visit(name, [])


def expand_use(tree, prefix=""):
    """Expand grouped imports before checking crate, super and alias paths."""
    if "{" not in tree:
        yield (prefix + tree).strip()
        return
    left, body = tree.split("{", 1)
    depth = start = 0
    for i, char in enumerate(body):
        if depth == 0 and char in ",}":
            if body[start:i].strip():
                yield from expand_use(body[start:i].strip(), prefix + left)
            start = i + 1
            if char == "}":
                return
        depth += (char == "{") - (char == "}")


def rust_paths(source, path, rules):
    # Expand aliases before inspecting both explicit and short calls. Resolve super
    # relative to the current file, including mod.rs and nested repository files.
    clean = re.sub(r'(?s)/\*.*?\*/|//[^\n]*|"(?:\\.|[^"\\])*"', " ", source)
    clean = re.sub(r"\s*::\s*", "::", clean)
    aliases = {}
    here = list(path.parts[:-1])
    if path.name not in {"mod.rs", "main.rs", "lib.rs"}:
        here.append(path.stem)

    def resolve(item):
        parts = item.split("::")
        first = parts[0]
        if first in {"crate", "hub_api", "portal_api"}:
            return parts[1:]
        if first in {"super", "self"}:
            scope = here.copy()
            while parts and parts[0] in {"super", "self"}:
                if parts.pop(0) == "super" and scope:
                    scope.pop()
            return scope + parts
        if first in aliases:
            return aliases[first] + parts[1:]
        return parts

    for tree in re.findall(r"\buse\s+([^;]+);", clean):
        for item in expand_use(" ".join(tree.split())):
            raw, *alias = re.split(r"\s+as\s+", item)
            parts = resolve(raw.removesuffix("::self"))
            if parts and parts[-1] != "*":
                aliases[alias[0] if alias else parts[-1]] = parts
            yield parts
    calls = re.sub(r"\buse\s+[^;]+;", "", clean)
    for item in re.findall(r"\b\w+(?:::\w+)+", calls):
        first, second, *_ = item.split("::")
        if (
            first in {"crate", "super", "self", "hub_api", "portal_api"}
            or first in aliases
            or first in rules
            and (rules is not HUB or second in PRIVATE)
        ):
            yield resolve(item)


BACKGROUND = {
    "release": {"expire_deployments"},
    "monitoring": {"ArchiveRetention", "mail_configured"},
    "tasks": {"FileRetention", "JobRetention"},
    "accounts": {"AccessEvents", "SessionRetention"},
}
PUBLIC = r"\bpub(?:\s*\(\s*(?:in\s+)?crate\s*\))?\s+"
METHOD = PUBLIC + r"((?:(?:async|unsafe|const|extern)\s+)*)fn\s+(\w+)"
SCOPE_METHODS = {
    "host_column": "sea_orm::sea_query::Expr",
    "visible_ids": "sea_orm::sea_query::SelectStatement",
    "current_binding": "SimpleExpr",
    "permitted_targets": "SimpleExpr",
    "current_epoch": "SimpleExpr",
}


def check_adapter(path, text):
    assert not re.search(PUBLIC + r"mod\s+(?:repository|entity)\b", text), (
        f"exposed repository {path}"
    )
    if "repository" not in path.parts:
        return
    if path.as_posix() == "hosts/repository/scope.rs":
        assert not re.search(
            r"\b(?:async|unsafe|impl|Tx|Store|connection|execute|exec)\b", text
        ), f"scope is expression-only {path}"
        for method in re.finditer(METHOD, text):
            modifier, name = method.groups()
            result = re.match(
                r"\s*\([^)]*\)\s*->\s*([\w:]+)\s*\{", text[method.end() :]
            )
            assert not modifier and result and SCOPE_METHODS.get(name) == result[1], (
                f"unknown scope export {name}"
            )
    else:
        assert not re.search(METHOD, text), f"unscoped adapter method {path}"
    if path.parts[1:] == ("repository", "mod.rs"):
        assert "use super::*" not in text, f"implicit application import {path}"


def check_rust(path, text, rules):
    owner = path.parts[0]
    edges = set()
    if owner in {"main.rs", "lib.rs"}:
        return edges
    if owner not in rules:
        assert owner in {
            "background.rs",
            "config.rs",
            "driver.rs",
            "journal.rs",
            "controller",
            "service",
            "repository",
            "domain",
        }, f"unclassified {path}"
    inner = next((p for p in path.parts if p in {"repository", "domain"}), None)
    for parts in rust_paths(text, path, rules):
        if (
            owner == "background.rs"
            and parts
            and parts[0] in {"controller", "repository"}
        ):
            raise AssertionError(f"background entry {path} -> {parts[0]}")
        if not parts or parts[0] not in rules:
            continue
        target = parts[0]
        if target == owner:
            if rules in (HUB, PORTAL) and inner and len(parts) > 1:
                module = parts[1]
                allowed = {inner, "domain", "*", "scope"}
                assert not module[0].islower() or module in allowed, (
                    f"reverse layer {path} -> {'::'.join(parts)}"
                )
            continue
        if owner == "background.rs":
            assert len(parts) == 2 and parts[1] in BACKGROUND.get(target, set()), (
                f"background entry {path} -> {'::'.join(parts)}"
            )
            continue
        assert target in rules.get(owner, set()), f"direction {path} -> {target}"
        assert not PRIVATE.intersection(parts[1:]) and "*" not in parts, (
            f"private dependency {path} -> {'::'.join(parts)}"
        )
        if rules in (HUB, PORTAL) and len(parts) > 2:
            assert parts[1] == "scope" or parts[1][0].isupper(), (
                f"private module {path} -> {'::'.join(parts)}"
            )
        if "scope" in parts[1:]:
            assert "repository" in path.parts, f"query outside adapter {path}"
        edges.add(target)
    if rules in (HUB, PORTAL) and owner in rules:
        check_adapter(path, text)
    return edges


def rust_graph(folder, rules):
    acyclic(rules)
    edges = {m: set() for m in rules}
    for p in sorted(folder.rglob("*.rs")):
        path = p.relative_to(folder)
        deps = check_rust(path, p.read_text(), rules)
        if path.parts[0] in edges:
            edges[path.parts[0]].update(deps)
    assert all((folder / m / "mod.rs").exists() for m in rules)
    acyclic(edges)
    for owner, targets in edges.items():
        print(folder.parent.name, owner, "->", ", ".join(sorted(targets)) or "-")


def check_js(path, dep):
    source, target = path.parts[0], dep.parts[0]
    assert target in WORKER, f"unknown Worker dependency {dep}"
    if source not in ("index.js", target):
        assert target in WORKER[source], f"direction {path} -> {dep}"
        assert target == "runtime" or "repository" not in dep.parts, (
            f"private dependency {path} -> {dep}"
        )
    if "repository" in dep.parts:
        assert source == "index.js" or "repository" in path.parts, (
            f"private dependency {path} -> {dep}"
        )


def worker_graph(worker):
    acyclic(WORKER)
    edges = {}
    for p in sorted(worker.rglob("*.js")):
        path = p.relative_to(worker)
        if set(path.parts) & {"build", "node_modules", ".wrangler", "dist", "target"}:
            continue
        assert path.parts[0] in WORKER or path.name == "index.js", path
        text = p.read_text()
        if "repository" not in path.parts:
            assert not re.search(
                r"\b(?:drizzle|select\s+.+\s+from|insert into|update\s+\w+\s+set|delete from)\b|\.prepare\(|\.storage\b|env\.DB\b",
                text,
                re.IGNORECASE,
            ), path
        edges[path] = set()
        for spec in re.findall(
            r"""(?:from\s+|import\s*\(?\s*)["']([^"']+)["']""", text
        ):
            if spec.startswith("."):
                dep = (p.parent / spec).resolve().relative_to(worker)
                if str(dep) in {"build/index.js", "build/index_bg.js"}:
                    continue
                check_js(path, dep)
                edges[path].add(dep)
    acyclic(edges)


def negative_checks():
    cases = {
        "reverse edge": lambda: check_rust(
            Path("accounts/service.rs"), "use crate::billing::resolve;", HUB
        ),
        "grouped private import": lambda: check_rust(
            Path("nodes/service.rs"),
            "use crate::{billing::{repository::Tx as X}};",
            HUB,
        ),
        "private call": lambda: check_rust(
            Path("release/service/mod.rs"),
            "crate::tasks::repository::jobs::write();",
            HUB,
        ),
        "leaked adapter": lambda: check_rust(
            Path("tasks/repository/jobs.rs"), "pub(crate) async fn submit() {}", HUB
        ),
        "cycle": lambda: acyclic({"a": {"b"}, "b": {"c"}, "c": {"a"}}),
        "Agent direction": lambda: check_rust(
            Path("files/mod.rs"), "use crate::control::poll;", AGENT
        ),
        "Worker private access": lambda: check_js(
            Path("sampling/routes.js"), Path("alerts/repository/leases.js")
        ),
        "Worker direction": lambda: check_js(
            Path("runtime/http.js"), Path("live/access.js")
        ),
    }
    for name, run in cases.items():
        try:
            run()
        except AssertionError as exc:
            print("REJECT", name, "-", exc)
        else:
            raise AssertionError(f"invalid fixture accepted: {name}")
