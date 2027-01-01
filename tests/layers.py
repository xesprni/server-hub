"""Architecture checks, independent of a running database."""

import re
from pathlib import Path

from boundaries import AGENT, HUB, PORTAL, negative_checks, rust_graph, worker_graph
from boundary_cases import exercise
from routes import inventory, manifest
from rust_layers import check_sql, check_worker
from portal_layers import verify_portal

assert __debug__, "assertions are required"
root = Path(__file__).resolve().parents[1]
src = root / "hub-api/src"
portal = root / "portal-api/src"
for folder, rules in ((src, HUB), (portal, PORTAL)):
    for file in folder.rglob("*.rs"):
        parts = file.relative_to(folder).parts
        layer = parts[0]
        if (layer in rules and layer != "controller") or layer == "background.rs":
            if file.stem in {"routes", "stream", "formats", "presenter"}:
                layer = "controller"
            else:
                layer = next(
                    (k for k in ("domain", "repository", "integration") if k in parts),
                    "service",
                )
        text = file.read_text()
        forbidden = "portal_api" if rules is HUB else "hub_api"
        assert not re.search(r"\b" + forbidden + r"\b", text), file
        if layer != "repository":
            check_sql(file, text)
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
            assert not re.search(
                r"\b(?:repository|integration|reqwest|tokio)\b", text
            ), file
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
assert {p.relative_to(portal).as_posix() for p in portal.rglob("*.sql")} == {
    "auth/repository/sql/rate.sql"
}
for p in portal.rglob("*.sql"):
    assert "$1" in p.read_text() and "$2" in p.read_text(), p
entities = list(src.rglob("repository/entity/*.rs"))
assert len([p for p in entities if p.name != "mod.rs"]) >= 30
portal_entities = list(portal.rglob("repository/entity/*.rs"))
assert len([p for p in portal_entities if p.name != "mod.rs"]) >= 27
entities += portal_entities
for p in entities:
    assert not re.search(r"\bSerialize\b", re.sub(r"//[^\n]*", "", p.read_text())), p
for p in (root / "agent/src").rglob("*.rs"):
    text = p.read_text()
    assert not re.search(
        r"\b(?:axum|hub_api|portal_api|sea_orm|sqlx|PgPool)\b", text
    ), p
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
for folder in ("console", "portal"):
    for file in (root / folder / "src").rglob("*.ts*"):
        other = "console" if folder == "portal" else "portal"
        assert not re.search(rf'[/"]{other}/src/', file.read_text()), file
for file in [
    f for ui in ("portal", "console") for f in (root / ui / "src").rglob("*.tsx")
]:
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
        r"\b(?:hub_api|portal_api|agent|axum|sea_orm|sqlx|tokio|reqwest)\b",
        file.read_text(),
    ), file
    assert len(file.read_text().splitlines()) <= 350, file
for p in (root / "database/src").rglob("*.rs"):
    text = p.read_text()
    assert not re.search(r"\b(?:hub_api|portal_api|agent|axum|sea_orm|reqwest)\b", text), p
    assert len(text.splitlines()) <= 350, p
rust_graph(src, HUB)
rust_graph(portal, PORTAL)
rust_graph(root / "agent/src", AGENT)
worker_graph(root / "monitor-worker")
check_worker(root / "monitor-worker/src")
verify_portal(root)
from shop_layers import verify_shop

verify_shop(root)
negative_checks()
exercise(root)
assert manifest(root) == (root / "tests/routes.tsv").read_text()
print("PASS", len(inventory(root)), "registered routes")
print("PASS boundaries, SQL isolation, component transport isolation, module size")
