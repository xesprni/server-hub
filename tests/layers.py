"""Architecture checks, independent of a running database."""

import re
from pathlib import Path

root = Path(__file__).resolve().parents[1]
src = root / "hub-api/src"
for file in src.rglob("*.rs"):
    layer = file.relative_to(src).parts[0]
    text = file.read_text()
    if layer != "repository":
        assert not re.search(
            r"\b(?:sqlx|sea_orm|PgPool|PgRow|DatabaseConnection)\b|\b(?:select\s+\S+\s+from|insert into|update [a-z_]+ set|delete from)\b",
            text,
            re.I,
        ), file
    if layer in {"controller", "main.rs"}:
        assert not re.search(r"\brepository\b|\.begin\(|\.commit\(", text), file
    if layer in {"service", "repository", "domain", "integration"}:
        assert not re.search(r"\baxum\b|\bcontroller::", text), file
    if layer in {"repository", "domain", "integration"}:
        assert not re.search(
            r"(?:use\s+crate::[^;]*\b(?:service|controller)\b|\bcrate::(?:service|controller)::)",
            text,
            re.S,
        ), file
    if layer == "domain":
        assert not re.search(r"\b(?:repository|integration|reqwest|tokio)\b", text), (
            file
        )
    assert len(text.splitlines()) <= 350, file
sql = src / "repository/sql"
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
for p in src.rglob("*.sql"):
    assert p.parent == sql and "$1" in p.read_text(), p
for p in (src / "repository/entity").glob("*.rs"):
    assert not re.search(r"\bSerialize\b", re.sub(r"//[^\n]*", "", p.read_text())), p
for p in (root / "agent/src").glob("*.rs"):
    text = p.read_text()
    assert not re.search(r"\b(?:axum|hub_api|sea_orm|sqlx|PgPool)\b", text), p
    if p.stem not in {
        "main",
        "client",
        "metrics",
        "policy",
        "artifacts",
        "release_asset",
    }:
        assert not re.search(r"\b(?:reqwest|client::post|/agent/)", text), p
    assert len(text.splitlines()) <= 350, p
for file in (root / "console/src").rglob("*.tsx"):
    assert not re.search(
        r"""import\s+(?!type\s+)[^;]*?from\s+["'][^"']*(?:/api|/client/[^"']+|/transfer)["']""",
        file.read_text(),
        re.S,
    ), file
    assert not re.search(
        r"\b(?:fetch|request)\(|new WebSocket|sessionStorage", file.read_text()
    ), file
worker = root / "monitor-worker"
for file in [
    worker / "index.js",
    worker / "notifications.js",
    *worker.glob("service/*.js"),
    *worker.glob("integration/*.js"),
    *worker.glob("domain/*.js"),
]:
    assert not re.search(
        r"\b(?:drizzle|select\s+.+\s+from|insert into|update\s+\w+\s+set|delete from)\b|\.prepare\(|\.storage\b|env\.DB\b",
        file.read_text(),
        re.I,
    ), file
print("PASS boundaries, SQL isolation, component transport isolation, module size")
