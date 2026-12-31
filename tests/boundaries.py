"""Business dependencies. Rust visibility enforces private access during compilation too."""

import re
from pathlib import Path

HUB = {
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
PRIVATE = {"repository", "entity", "service", "domain", "routes", "integration"}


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
        yield (prefix + re.split(r"\s+as\s+", tree)[0]).strip().replace(" ", "")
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


def references(source, path, rules):
    # Grouped imports and direct qualified calls are both common here. Ignore comments.
    clean = re.sub(r"//[^\n]*|/\*[\s\S]*?\*/", "", source)
    uses = re.findall(r"\buse\s+([^;]+);", clean)
    imports = [name for tree in uses for name in expand_use(" ".join(tree.split()))]
    calls = re.sub(r"\buse\s+[^;]+;", "", clean)
    calls = re.sub(r"\s*::\s*", "::", calls)
    imports += re.findall(r"\b(?:crate|super|hub_api)(?:::\w+)+", calls)
    if rules is AGENT:
        # The Agent also imports the parent namespace in local adapters.
        imports += re.findall(r"(?<!::)\b(?:" + "|".join(rules) + r")::\w+", calls)
    for item in imports:
        parts = item.split("::")
        if parts[0] in {"crate", "hub_api"}:
            parts.pop(0)
        elif parts[0] == "super":
            depth = len(path.parts) - (2 if path.name == "mod.rs" else 1)
            while parts and parts[0] == "super":
                depth -= 1
                parts.pop(0)
            if depth >= 0:
                continue
        if parts and parts[0] in rules:
            yield parts


def check_rust(path, text, rules):
    owner = path.parts[0]
    edges = set()
    if owner in {"main.rs", "lib.rs", "background.rs"}:
        return edges
    if owner not in rules:
        assert owner in {
            "config.rs",
            "driver.rs",
            "journal.rs",
            "controller",
            "service",
            "repository",
            "domain",
        }, f"unclassified {path}"
    for parts in references(text, path, rules):
        target = parts[0]
        if target == owner:
            continue
        assert target in rules.get(owner, set()), f"direction {path} -> {target}"
        assert not PRIVATE.intersection(parts[1:]) and "*" not in parts, (
            f"private dependency {path} -> {'::'.join(parts)}"
        )
        if "scope" in parts[1:]:
            assert "repository" in path.parts, f"query outside adapter {path}"
        edges.add(target)
    if rules is HUB and owner in HUB:
        assert not re.search(
            r"pub(?:\(crate\))?\s+mod\s+(?:repository|entity)\b", text
        ), f"exposed repository {path}"
        if "repository" in path.parts and path.name != "scope.rs":
            assert not re.search(r"pub(?:\(crate\))?\s+(?:async\s+)?fn\b", text), (
                f"unscoped adapter method {path}"
            )
        if path.parts[1:] == ("repository", "mod.rs"):
            assert "use super::*" not in text, f"implicit application import {path}"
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
