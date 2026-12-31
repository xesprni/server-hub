"""Mutate real files in memory, checking both the original and the exact failure reason."""

from pathlib import Path

from boundaries import HUB, PORTAL, check_rust
from rust_layers import check_sql, worker_unit


def exercise(root):
    hub = root / "hub-api/src"
    worker = root / "monitor-worker/src"

    def rust(path, text):
        return check_rust(path, text, HUB)

    def case(path, suffix, reason, check=rust, src=hub):
        target = Path(path)
        original = (src / target).read_text()
        check(target, original)
        try:
            check(target, original + "\n" + suffix)
        except AssertionError as error:
            assert reason in str(error), (target, reason, error)
            print("REJECT fixture", path, reason)
        else:
            raise AssertionError(f"missed violation in {target}: {suffix[:100]}")

    for code in (
        "use crate::billing; billing::service::save();",
        "use crate::billing as b; b::domain::x();",
        "use crate::{billing as b}; b::repository::x();",
        "use crate::{billing::{self as b}}; b::domain::x();",
        "use crate::{billing::{domain as d}};",
    ):
        case("nodes/service.rs", code, "private dependency")
    case(
        "background.rs", "use crate::monitoring::repository::read;", "background entry"
    )
    case("background.rs", "use crate::accounts::undocumented;", "background entry")
    case("accounts/mod.rs", "pub(in crate) mod entity;", "exposed repository")
    for prefix in (
        "pub(in crate) async",
        "pub(crate) unsafe",
        "pub const",
        "pub async unsafe",
    ):
        case("tasks/repository/jobs.rs", prefix + " fn leak() {}", "unscoped adapter")
    case(
        "hosts/repository/scope.rs",
        "pub fn leak() -> SimpleExpr {todo!()}",
        "unknown scope",
    )
    case("hosts/repository/scope.rs", "fn write(tx:&Tx) {}", "expression-only")
    case(
        "billing/repository/mod.rs", "use super::subscriptions::save;", "reverse layer"
    )
    case("tasks/domain/mod.rs", "use crate::tasks::transfers::manage;", "reverse layer")
    case(
        "routing/repository/plans.rs", "use super::super::plans::edit;", "reverse layer"
    )
    case("routing/domain/mod.rs", "use crate::routing::sync::claim;", "reverse layer")
    case("routing/mod.rs", "use crate::probes::run;", "direction")
    case(
        "routing/mod.rs",
        "use crate::{billing as b}; b::repository::x();",
        "private dependency",
    )
    for statement in (
        "SELECT a, b FROM workloads",
        "UPDATE public.hosts SET active=$1",
    ):
        case(
            "routing/plans.rs",
            f'let q = "{statement}";',
            "SQL outside adapter",
            check_sql,
        )
    case(
        "alerts/mod.rs",
        "use crate::ingress::same_digest;",
        "Worker direction",
        worker_unit,
        worker,
    )
    case(
        "alerts/transition.rs", "use worker::Env;", "Worker domain", worker_unit, worker
    )
    case(
        "alerts/mod.rs",
        "use sea_orm::EntityTrait;",
        "SQL outside adapter",
        worker_unit,
        worker,
    )
    case("alerts/mod.rs", "\n" * 351, "Worker size", worker_unit, worker)
    portal = root / "portal-api/src"

    def public(path, text):
        return check_rust(path, text, PORTAL)

    case(
        "commerce/service.rs",
        "use crate::{routing as r}; r::repository::load();",
        "private dependency",
    )
    case(
        "commerce/domain/mod.rs", "use crate::commerce::service::save;", "reverse layer"
    )
    case(
        "account/service.rs",
        "use portal_api::{auth as a}; a::repository::login();",
        "private dependency",
        public,
        portal,
    )
    case("auth/mod.rs", "use crate::account::profile;", "direction", public, portal)
    case(
        "auth/domain/mod.rs",
        "use crate::auth::service::login;",
        "reverse layer",
        public,
        portal,
    )
    case(
        "catalog/service.rs",
        "use sea_orm::EntityTrait;",
        "SQL outside adapter",
        check_sql,
        portal,
    )
    case(
        "site/mod.rs",
        "pub(crate) mod repository;",
        "exposed repository",
        public,
        portal,
    )
    # Positive examples deliberately use grouped aliases, scoped visibility and the
    # word 'select' as a normal program identifier.
    rust(Path("nodes/service.rs"), "use crate::{billing as b}; b::report();")
    rust(Path("tasks/repository/jobs.rs"), "pub(in crate::tasks) async fn update() {}")
    rust(Path("background.rs"), "use crate::monitoring::mail_configured;")
    check_sql(Path("routing/plans.rs"), "let choice = select(value); let from = 0;")
    worker_unit(Path("ingress.rs"), "crate::limits::length_status(None);")
    print("PASS mutation controls and expected rejection reasons")
