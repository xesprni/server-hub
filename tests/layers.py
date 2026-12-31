"""Architecture checks, independent of a running database."""

import re
from pathlib import Path

from boundaries import AGENT, HUB, negative_checks, rust_graph, worker_graph
from routes import inventory, manifest

assert __debug__, "assertions are required"
root = Path(__file__).resolve().parents[1]
src = root / "hub-api/src"
for file in src.rglob("*.rs"):
    parts = file.relative_to(src).parts
    layer = parts[0]
    if layer in HUB or layer == "background.rs":
        if file.stem in {"routes", "stream", "formats"}:
            layer = "controller"
        else:
            layer = next(
                (k for k in ("domain", "repository", "integration") if k in parts),
                "service",
            )
    text = file.read_text()
    if layer != "repository":
        assert not re.search(
            r"\b(?:sqlx|sea_orm|PgPool|PgRow|DatabaseConnection|DatabaseTransaction)\b|\.connection\s*\(|\b(?:select\s+\S+\s+from|insert into|update [a-z_]+ set|delete from)\b",
            text,
            re.IGNORECASE,
        ), file
    if layer in {"controller", "main.rs"}:
        assert not re.search(
            r"\brepository\b|\.begin\(|\.commit\(|\.rollback\(|\.store\b", text
        ), file
    if layer in {"service", "repository", "domain", "integration"}:
        assert not re.search(r"\baxum\b|\bcontroller::", text), file
    if layer in {"repository", "domain", "integration"}:
        assert not re.search(
            r"(?:use\s+crate::[^;]*\b(?:service|controller)\b|\bcrate::(?:service|controller)::)",
            text,
            re.DOTALL,
        ), file
    if layer == "domain":
        assert not re.search(r"\b(?:repository|integration|reqwest|tokio)\b", text), (
            file
        )
    assert len(text.splitlines()) <= 350, file
allowed = {
    "activate",
    "claim_mail",
    "charge",
    "download",
    "inventory",
    "mail_results",
    "quota",
    "subscriptions",
    "timeline",
    "traffic",
}
assert {p.stem for p in src.rglob("*.sql")} == allowed
assert len(list(src.rglob("*.sql"))) == len(allowed)
for p in src.rglob("*.sql"):
    assert p.parent.parts[-2:] == ("repository", "sql") and "$1" in p.read_text(), p
    assert p.relative_to(src).parts[0] in HUB, p
entities = list(src.rglob("repository/entity/*.rs"))
assert len([p for p in entities if p.name != "mod.rs"]) >= 30
for p in entities:
    assert not re.search(r"\bSerialize\b", re.sub(r"//[^\n]*", "", p.read_text())), p
for p in (root / "agent/src").rglob("*.rs"):
    text = p.read_text()
    assert not re.search(r"\b(?:axum|hub_api|sea_orm|sqlx|PgPool)\b", text), p
    if str(p.relative_to(root / "agent/src")) not in {
        "main.rs",
        "control/client.rs",
        "monitoring/metrics.rs",
        "policy/mod.rs",
        "release/artifacts.rs",
        "release/release_asset.rs",
    }:
        assert not re.search(r"\b(?:reqwest|client::post|/agent/)", text), p
    assert len(text.splitlines()) <= 350, p
for file in (root / "console/src").rglob("*.tsx"):
    assert not re.search(
        r"""import\s+(?!type\s+)[^;]*?from\s+["'][^"']*(?:/api|/client/[^"']+|/transfer)["']""",
        file.read_text(),
        re.DOTALL,
    ), file
    assert not re.search(
        r"\b(?:fetch|request)\(|new WebSocket|sessionStorage", file.read_text()
    ), file
for file in (root / "shared/src").rglob("*.rs"):
    assert not re.search(
        r"\b(?:hub_api|agent|axum|sea_orm|sqlx|tokio|reqwest)\b", file.read_text()
    ), file
    assert len(file.read_text().splitlines()) <= 350, file
rust_graph(src, HUB)
rust_graph(root / "agent/src", AGENT)
worker_graph(root / "monitor-worker")
negative_checks()
assert manifest(root) == (root / "tests/routes.tsv").read_text()
print("PASS", len(inventory(root)), "registered routes")
print("PASS boundaries, SQL isolation, component transport isolation, module size")
