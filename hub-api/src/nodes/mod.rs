mod routes;
use crate::billing::report;
use crate::config::{setting, token};
use crate::hosts;
use crate::service::Hub;
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
pub(crate) use routes::routes;
mod groups;
mod panel;
mod rebind;
mod repository;
mod service;
struct Nodes;
impl Action for Nodes {
    fn issued(op: &str) -> Option<&'static str> {
        match op {
            "machine" => Some("key"),
            "rotateMachine" => Some("key"),
            "rotateNode" => Some("key"),
            "node" => Some("key"),
            _ => None,
        }
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        let op = cmd.operation;
        let v = cmd.body;
        service::manage(tx, a, op, v).await
    }
}

use crate::{
    registry::{Contact, Gateway, Node, NodeCatalog, NodeCredentials, NodeIdentity, Server},
    release::ReleaseLedger,
};
