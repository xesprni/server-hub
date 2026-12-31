mod routes;
use crate::config::{setting, token};
use crate::service::Hub;
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
use crate::{
    release,
    tasks::{inspection, transfers, upgrades},
};
pub(crate) use routes::routes;
mod admin;
mod agent;
use crate::hosts::{self, check};
struct Probes;
impl Action for Probes {
    fn issued(op: &str) -> Option<&'static str> {
        match op {
            "enroll" => Some("enrollment"),
            _ => None,
        }
    }
    fn idempotent(op: &str) -> bool {
        matches!(op, "adopt")
    }
    fn invalidate(op: &str) -> Option<bool> {
        matches!(op, "moveHost" | "policy" | "revoke").then_some(op == "revoke")
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        let op = cmd.operation;
        let v = cmd.body;
        admin::manage(tx, a, op, v).await
    }
}

use crate::hosts::FeedCursor;
use crate::{
    accounts::Principals,
    hosts::{Fleet, Host, InstanceLocks, Inventory, RegisteredAgent},
    monitoring::IncidentSink,
    registry::NodeCatalog,
    tasks::{Queue, Task, TransferLifecycle, UpgradeProgress, WriteFence},
};
