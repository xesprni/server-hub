mod routes;
use crate::config::{setting, token};
use crate::service::Hub;
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
pub(crate) use routes::routes;
mod formats;
mod subscriptions;
mod traffic;
pub(crate) use traffic::report;
struct Billing;
impl Action for Billing {
    fn issued(op: &str) -> Option<&'static str> {
        match op {
            "subscription" => Some("link"),
            "rotate" => Some("link"),
            _ => None,
        }
    }
    fn idempotent(op: &str) -> bool {
        matches!(op, "reset")
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        let op = cmd.operation;
        let v = cmd.body;
        match op {
            "quotaEvents" | "traffic" | "reports" => traffic::list(tx, a, op, v).await,
            _ => subscriptions::manage(tx, a, op, v).await,
        }
    }
}

mod domain;
use domain::{SubConfig, Subscription, Usage};
mod repository;
use crate::registry::{NodeCatalog, Server};

mod delivery;
use delivery::{Entitlements, Grant};
pub(crate) use delivery::{Selection, editable_members, select};
