"""Layer checks shared by production scans and mutation fixtures."""

import re
from pathlib import Path

from boundaries import acyclic, rust_paths

SQL = re.compile(
    r"\b(?:sqlx|sea_orm|PgPool|PgRow|DatabaseConnection|DatabaseTransaction)\b"
    r"|\.connection\s*\("
    r"|\b(?:select\s+[^;]+?\s+from|insert\s+into|update\s+[\w.\"]+\s+set|delete\s+from)\b",
    re.IGNORECASE,
)


def check_sql(path, text):
    assert not SQL.search(text), f"SQL outside adapter {path}"


RUST_WORKER = {"ingress": {"limits"}, "alerts": set(), "limits": set(), "budget": set()}


def worker_unit(path: Path, text):
    owner = Path(path.parts[0]).stem
    assert len(text.splitlines()) <= 350, f"Worker size {path}"
    check_sql(path, text)
    assert not re.search(r"\b(?:hub_api|axum|reqwest|tokio)\b", text), (
        f"Worker transport {path}"
    )
    if owner == "lib":
        return set()
    assert owner in RUST_WORKER, f"unclassified Worker module {path}"
    if owner != "ingress":
        assert not re.search(
            r"\b(?:Request|Response|Env|D1Database|DurableObject|fetch|Storage|WebSocket)\b"
            r"|worker::(?!wasm_bindgen)",
            text,
        ), f"Worker domain {path}"
    edges = set()
    for parts in rust_paths(text, path, RUST_WORKER):
        if not parts or parts[0] not in RUST_WORKER or parts[0] == owner:
            continue
        assert parts[0] in RUST_WORKER[owner], f"Worker direction {path} -> {parts[0]}"
        assert len(parts) <= 2 and "*" not in parts, f"Worker private access {path}"
        edges.add(parts[0])
    return edges


def check_worker(folder):
    graph = {name: set() for name in RUST_WORKER}
    for file in sorted(folder.rglob("*.rs")):
        path = file.relative_to(folder)
        deps = worker_unit(path, file.read_text())
        if path.name != "lib.rs":
            graph[Path(path.parts[0]).stem].update(deps)
    acyclic(RUST_WORKER)
    acyclic(graph)
