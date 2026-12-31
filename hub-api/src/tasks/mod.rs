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
mod inspection;
pub(crate) use inspection::{finish, mutation, permitted};
mod transfers;
pub(crate) use transfers::{checked_receipt, receipt as transfer_receipt};
mod upgrades;
pub(crate) use upgrades::ack;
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

mod domain;
pub(crate) use domain::{Batch, Job, Task};
use domain::{Part, Transfer};
mod repository;
pub(crate) trait Queue {
    async fn enqueue(&self, j: Job<'_>) -> Result<i64>;
    async fn lock_task(&self, host: &str, id: i64) -> Result<Task>;
    async fn next_task(&self, host: &str) -> Result<Option<Task>>;
    async fn task_state(&self, id: i64, state: &str, result: Option<V>) -> Result<()>;
}

pub(crate) trait JobRetention {
    async fn expire_jobs(&self, at: i64, result_cutoff: i64, upgrade_cutoff: i64) -> Result<()>;
}

pub(crate) trait TransferLifecycle {
    async fn active_parts(&self, host: &str) -> Result<Vec<String>>;
    async fn cancel_host_parts(&self, host: &str) -> Result<()>;
    async fn cancel_stale_parts(&self, host: &str) -> Result<()>;
    async fn transfer_open(&self, task: i64) -> Result<bool>;
    async fn transfer_result(
        &self,
        task: i64,
        state: &str,
        meta: Option<(i64, &str)>,
    ) -> Result<()>;
}

pub(crate) trait FileRetention {
    async fn prune_transfers(&self, at: i64) -> Result<()>;
}

pub(crate) trait UpgradeProgress {
    async fn upgrade_state(&self, task: i64, state: &str) -> Result<()>;
    async fn batch_for_task(&self, host: &str, task: i64) -> Result<Option<Batch>>;
}

pub(crate) trait WriteFence {
    async fn no_uncertain_job(&self, host: &str, service: &str) -> Result<()>;
    async fn fence_writes(&self, targets: &[String], service: &str) -> Result<()>;
    async fn last_step(&self, release: i64) -> Result<Task>;
    async fn due_jobs(&self, host: Option<&str>, at: i64) -> Result<Vec<Task>>;
}

use crate::{
    accounts::Principals,
    hosts::{Fleet, Host, InstanceLocks, Inventory},
};
