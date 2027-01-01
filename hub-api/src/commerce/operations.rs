use super::{domain::plain, repository};
use crate::{domain::*, repository::Tx, service::Command};
pub(super) fn handles(op: &str) -> bool {
    matches!(
        op,
        "commerce.products.notices.read"
            | "commerce.products.announce"
            | "commerce.products.broadcast"
            | "commerce.products.withdraw"
            | "commerce.customers.services.read"
            | "commerce.customers.pause"
            | "commerce.customers.restore"
            | "commerce.customers.notify"
            | "commerce.customers.binding.detail"
    )
}
pub(super) fn authorize(a: &Actor, op: &str) -> Result<()> {
    ensure(a.scope.is_empty(), DENY)?;
    if op == "commerce.customers.binding.detail" {
        a.require("subscriptions")?;
        ensure(
            a.menus.is_empty() || a.menus.iter().any(|m| m == "subscriptions"),
            DENY,
        )?;
    }
    if op.starts_with("commerce.products.") || op == "commerce.customers.notify" {
        a.require("commerce.global")?;
    }
    if op.ends_with(".read") {
        a.require(op)?;
    }
    if op.starts_with("commerce.customers.") && op != "commerce.customers.notify" {
        a.require("commerce.customers.services.read")?;
    }
    if op.starts_with("commerce.products.") {
        a.require("commerce.products.notices.read")?;
    }
    Ok(())
}
pub(super) async fn execute(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
    let mut v = cmd.body.clone();
    let op = cmd.operation.strip_prefix("commerce.").ok_or(BAD)?;
    if matches!(op, "products.announce" | "customers.notify") {
        let items = v["translations"].as_object().ok_or(BAD)?;
        ensure(items.len() == 6, BAD)?;
        for lang in ["en", "zh-CN", "zh-TW", "ja", "ko", "ru"] {
            let t = items.get(lang).ok_or(BAD)?;
            plain(string(t, "title")?, 100)?;
            plain(t["body"].as_str().ok_or(BAD)?, 1200)?;
        }
    }
    if op == "customers.notify" {
        ensure(
            v.as_object().ok_or(BAD)?.keys().all(|k| {
                matches!(
                    k.as_str(),
                    "translations" | "resource" | "reason" | "expected" | "target_id" | "action"
                )
            }),
            BAD,
        )?;
        v["command"] = json!(hash(cmd.idempotency.ok_or(BAD)?));
    }
    let mut result = repository::operate(tx, op, v, a).await?;
    if op == "customers.services.read"
        && (!a.can("subscriptions")
            || !a.menus.is_empty() && !a.menus.iter().any(|m| m == "subscriptions"))
    {
        for row in result.as_array_mut().ok_or(DOWN)? {
            row.as_object_mut().ok_or(DOWN)?.remove("subscription_id");
        }
    }
    Ok(result)
}
