mod delivery;
mod domain;
mod finance;
mod operations;
pub use delivery::fulfill;
mod repository;
mod routes;
mod service;
use crate::{
    domain::*,
    repository::Tx,
    service::{Action, Command},
};
pub(crate) use routes::routes;

struct Commerce;
impl Action for Commerce {
    fn authorize(a: &Actor, cmd: &Command<'_>) -> Result<()> {
        ensure(crate::config::commerce_enabled(), DENY)?;
        let op = cmd.operation;
        let (menu, read) = if op.starts_with("commerce.channels.") {
            ("commerce.channels", "commerce.channels.read")
        } else if op.starts_with("commerce.orders.") {
            ("commerce.customers", "commerce.orders.read")
        } else if op.starts_with("commerce.wise.") {
            ("commerce.customers", "commerce.wise.read")
        } else if op.starts_with("commerce.brand.") {
            ("commerce.products", "commerce.brand.read")
        } else if op.starts_with("commerce.products.") {
            ("commerce.products", "commerce.products.read")
        } else {
            ("commerce.customers", "commerce.customers.read")
        };
        ensure(
            a.menus.is_empty() || a.menus.iter().any(|m| m == menu),
            DENY,
        )?;
        a.require(read)?;
        if operations::handles(op) {
            operations::authorize(a, op)?;
        }
        if Self::idempotent(op) {
            let permission = match op {
                "commerce.brand.rollback" => "commerce.brand.publish",
                "commerce.products.create" | "commerce.products.delete" => {
                    "commerce.products.write"
                }
                _ => op,
            };
            a.require(permission)?;
            if matches!(
                op,
                "commerce.products.create" | "commerce.products.write" | "commerce.products.delete"
            ) {
                a.require("commerce.pricing.write")?;
            }
            ensure(cmd.idempotency.is_some(), BAD)?;
            domain::plain(string(cmd.body, "reason")?, 150)?;
            num(cmd.body, "expected")?;
        }
        Ok(())
    }
    fn created_target<'a>(op: &str, result: &'a V) -> Option<&'a str> {
        (op == "commerce.products.announce")
            .then(|| result["id"].as_str())
            .flatten()
    }
    fn idempotent(op: &str) -> bool {
        !op.ends_with(".read") && !op.ends_with(".detail")
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        let product = Self::idempotent(cmd.operation)
            && !operations::handles(cmd.operation)
            && cmd.operation.starts_with("commerce.products.");
        if product {
            tx.serialize("routing:mutations").await?;
        }
        let before = if product && cmd.operation != "commerce.products.create" {
            let id = string(cmd.body, "resource")?.parse().map_err(|_| BAD)?;
            repository::price_snapshot(tx, a, id).await?
        } else {
            V::Null
        };
        let result = service::execute(tx, a, cmd).await?;
        if Self::idempotent(cmd.operation) {
            let target = result["id"].as_str().unwrap_or(cmd.target);
            let details = if product {
                let id = target.parse().map_err(|_| DOWN)?;
                let after = repository::price_snapshot(tx, a, id).await?;
                json!({"before":before,"after":after})
            } else if operations::handles(cmd.operation) {
                operations::audit(cmd, &result)
            } else {
                finance::audit(cmd, &result)
            };
            repository::audit(
                tx,
                a,
                cmd.operation,
                target,
                string(cmd.body, "reason")?,
                cmd.request_id,
                details,
            )
            .await?;
        }
        Ok(result)
    }
}
