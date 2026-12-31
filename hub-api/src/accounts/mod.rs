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
