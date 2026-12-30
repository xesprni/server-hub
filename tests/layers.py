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
            r"\b(?:sqlx|sea_orm|PgPool|PgRow|DatabaseConnection)\b|\b(?:SELECT|INSERT INTO|UPDATE [a-z_]+ SET|DELETE FROM)\b",
            text,
        ), file
    if layer == "controller":
        assert not re.search(r"\brepository\b|\.begin\(|\.commit\(", text), file
    if layer in {"service", "repository", "domain", "integration"}:
        assert not re.search(r"\baxum\b|\bcontroller::", text), file
    if layer in {"repository", "domain", "integration"}:
        assert not re.search(r"crate::(service|controller)", text), file
    if layer == "domain":
        assert not re.search(r"\b(?:repository|integration|reqwest|tokio)\b", text), (
            file
        )
    assert len(text.splitlines()) <= 350, file
for file in (root / "console/src").rglob("*.tsx"):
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
        r"\b(?:drizzle|SELECT|INSERT|UPDATE|DELETE)\b|\.prepare\(|\.storage\b|env\.DB\b",
        file.read_text(),
    ), file
print("PASS boundaries, SQL isolation, component transport isolation, module size")
