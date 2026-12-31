mod routes;
use crate::config::{setting, token};
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
pub(crate) use routes::routes;
mod service;
struct Accounts;
impl Action for Accounts {
    fn issued(op: &str) -> Option<&'static str> {
        match op {
            "login" => Some("session"),
            "grant" => Some("key"),
            _ => None,
        }
    }
    fn scoped(op: &str) -> bool {
        matches!(op, "me")
    }
    fn invalidate(op: &str) -> Option<bool> {
        matches!(op, "grant" | "role" | "logout").then_some(false)
    }
    fn validate(op: &str, v: &V) -> Result<()> {
        if op == "grant" {
            ensure(
                v.get("scope").is_none_or(V::is_string)
                    && v.get("enabled").is_none_or(V::is_boolean),
                BAD,
            )?;
        }
        Ok(())
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        let op = cmd.operation;
        let v = cmd.body;
        service::manage(tx, a, op, v, cmd.credential).await
    }
}

mod repository;
pub(crate) trait Principals {
    async fn actor(&self, name: &str) -> Result<Actor>;
    async fn actors(&self, names: &[String]) -> Result<Vec<Actor>>;
}

pub(crate) trait SessionRetention {
    async fn prune_sessions(&self, at: i64) -> Result<()>;
}

pub(crate) trait AccessClock {
    async fn invalidate(&self, kind: &str, target: &str) -> Result<i64>;
    async fn ticket_context(&self, a: &Actor, host: &str, credential: &str) -> Result<V>;
}

pub(crate) trait AccessEvents {
    async fn invalidations(&self) -> Result<Vec<V>>;
    async fn acknowledge(&self, ids: Vec<i64>) -> Result<()>;
    async fn prune_events(&self, at: i64) -> Result<()>;
}
