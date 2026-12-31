mod routes;
use crate::config::token;
use crate::monitoring::{readings, visible};
use crate::service::Hub;
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
pub(crate) use routes::routes;
mod service;
mod stream;
pub use stream::serve;
struct Display;
impl Action for Display {
    fn issued(op: &str) -> Option<&'static str> {
        match op {
            "grantDisplay" => Some("key"),
            _ => None,
        }
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        let op = cmd.operation;
        let v = cmd.body;
        service::manage(tx, a, op, v).await
    }
}

mod repository;
use crate::hosts::Host;
