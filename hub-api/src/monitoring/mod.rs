mod routes;
use crate::hosts;
use crate::service::Hub;
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
pub(crate) use routes::routes;
pub use service::access_changed;
pub(crate) mod overview;
mod service;
mod sync;
struct Monitoring;
impl Action for Monitoring {
    async fn execute(hub: &Hub, cmd: Command<'_>) -> Result<V> {
        if service::remote(&cmd) {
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
