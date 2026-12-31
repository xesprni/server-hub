mod routes;
use crate::config::{setting, token};
use crate::hosts;
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
pub(crate) use routes::routes;
mod commands;
use hosts::{check, managed};
pub(crate) mod inspection;
pub(crate) mod transfers;
pub(crate) mod upgrades;
struct Tasks;
impl Action for Tasks {
    fn idempotent(op: &str) -> bool {
        matches!(op, "task" | "file" | "newUpgrade")
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        let op = cmd.operation;
        let v = cmd.body;
        match op {
            "task" | "file" | "result" => commands::manage(tx, a, op, v).await,
            "inspectTask" | "fenceTask" => inspection::request(tx, a, op, v).await,
            "upgrades" | "newUpgrade" => upgrades::manage(tx, a, v, op == "newUpgrade").await,
            _ => transfers::manage(tx, a, op, v).await,
        }
    }
}
