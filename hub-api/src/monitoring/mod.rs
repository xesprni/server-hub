mod routes;
use crate::hosts;
use crate::service::Hub;
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
pub use remote::access_changed;
pub(crate) use routes::routes;
mod overview;
pub(crate) use overview::{readings, visible};
mod remote;
mod service;
mod sync;
struct Monitoring;
impl Action for Monitoring {
    async fn execute(hub: &Hub, cmd: Command<'_>) -> Result<V> {
        if remote::remote(&cmd) {
            hub.remote(cmd).await
        } else {
            hub.execute::<Self>(cmd).await
        }
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        let op = cmd.operation;
        let v = cmd.body;
        service::manage(tx, a, op, v).await
    }
}

mod domain;
use domain::Mail;
mod delivery;
mod integration;
pub(crate) use delivery::mail_configured;
mod repository;
pub(crate) trait IncidentSink {
    async fn ingest(&self, events: Vec<V>) -> Result<()>;
}

pub(crate) trait ArchiveRetention {
    async fn prune_hours(&self, archive_cutoff: i64) -> Result<()>;
}

use crate::{
    accounts::{AccessClock, AccessEvents},
    hosts::{FeedConfig, FeedCursor, Fleet, Host},
    repository::Credentials,
};
