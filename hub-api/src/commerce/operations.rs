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
        let items = v["translations"].as_object_mut().ok_or(BAD)?;
        ensure(items.len() == 6, BAD)?;
        for lang in ["en", "zh-CN", "zh-TW", "ja", "ko", "ru"] {
            let t = items.get_mut(lang).ok_or(BAD)?;
            plain(string(t, "title")?, 100)?;
            let body = t["body"]
                .as_str()
                .ok_or(BAD)?
                .replace("\r\n", "\n")
                .replace('\r', "\n");
            let body = body.trim();
            plain(&body.replace('\n', " "), 1200)?;
            t["body"] = json!(body);
        }
    }
    if op == "products.notices.read" {
        let offset = v
            .get("offset")
            .map(|n| n.as_str().ok_or(BAD)?.parse::<u32>().map_err(|_| BAD))
            .transpose()?
            .unwrap_or(0);
        v["offset"] = json!(offset.to_string());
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

// Never audit user supplied message text or arbitrary payload fields.
pub(super) fn audit(cmd: &Command<'_>, result: &V) -> V {
    let mut data = json!({"expected":cmd.body["expected"].as_u64(),"resource": result["id"]});
    for field in ["version", "revision"] {
        if let Some(value) = result[field].as_u64() {
            data[field] = json!(value);
        }
    }
    match cmd.operation {
        "commerce.products.broadcast" | "commerce.products.withdraw" => {
            data["published"] = json!(cmd.operation == "commerce.products.broadcast");
        }
        "commerce.products.announce" | "commerce.customers.notify" => {
            data["locales"] = json!(6);
            if cmd.operation == "commerce.customers.notify" {
                data["action"] = json!(
                    cmd.body["action"]
                        .as_str()
                        .filter(|a| matches!(*a, "order" | "service" | "renew"))
                        .unwrap_or("none")
                );
                data["audience"] = json!("customer");
            }
        }
        _ => data["paused"] = json!(cmd.operation == "commerce.customers.pause"),
    }
    for field in ["service_id", "target_id"] {
        if let Some(value) = cmd.body[field]
            .as_str()
            .and_then(|s| s.parse::<uuid::Uuid>().ok())
        {
            data[field] = json!(value.to_string());
        }
    }
    data
}
