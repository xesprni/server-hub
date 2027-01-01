use super::{domain::plain, repository};
use crate::{domain::*, repository::Tx, service::Command};
use shared::vault::Keys;
use std::env;

pub(super) fn operation(op: &str) -> Option<&str> {
    op.strip_prefix("commerce.").filter(|p| {
        ["channels.", "wise.", "orders.", "wallet."]
            .iter()
            .any(|k| p.starts_with(k))
    })
}
pub(super) fn audit(cmd: &Command<'_>, result: &V) -> V {
    if operation(cmd.operation).is_none() {
        return json!({});
    }
    let mut data = json!({"outcome":result});
    for key in [
        "expected",
        "kind",
        "enabled",
        "environment",
        "minor",
        "direction",
        "review_id",
        "action",
        "refund_id",
        "observed",
    ] {
        if let Some(value) = cmd.body.get(key).filter(|v| {
            v.is_number() || v.is_boolean() || v.as_str().is_some_and(|s| s.len() <= 36)
        }) {
            data[key] = value.clone();
        }
    }
    data
}

fn channel(v: &V) -> Result<V> {
    let kind = string(v, "kind")?;
    let environment = string(v, "environment")?;
    let merchant = string(v, "merchant")?;
    ensure(id(merchant), BAD)?;
    let local = environment == "sandbox";
    ensure(
        match (kind, environment) {
            ("balance", "internal") => merchant == "wallet",
            ("stripe" | "crypto" | "wise", "sandbox") => {
                cfg!(all(feature = "lab", debug_assertions))
                    && env::var("P2_SANDBOX").as_deref() == Ok("1")
                    && env::var("APP_ENV").as_deref() == Ok("development")
                    && env::var("BIND")
                        .ok()
                        .and_then(|s| s.parse::<std::net::SocketAddr>().ok())
                        .is_some_and(|a| a.ip().is_loopback())
            }
            ("stripe" | "crypto" | "wise", "live") => {
                env::var("ALLOW_LIVE_PAYMENTS").as_deref() == Ok("1")
                    && env::var("P2_SANDBOX").as_deref() != Ok("1")
            }
            _ => false,
        },
        DENY,
    )?;
    let mut settings = json!({});
    let s = &v["settings"];
    if let Some(sec) = s.get("poll_seconds") {
        ensure(sec.as_u64().is_some_and(|n| (5..=600).contains(&n)), BAD)?;
        settings["poll_seconds"] = sec.clone();
    }
    match kind {
        "crypto" => {
            let pairs = s["pairs"].as_array().ok_or(BAD)?;
            ensure(!pairs.is_empty() && pairs.len() <= 16, BAD)?;
            for p in pairs {
                ensure(
                    matches!(
                        p.as_str(),
                        Some(
                            "USDT:TRC20"
                                | "USDT:ERC20"
                                | "USDT:Arbitrum"
                                | "USDT:Polygon"
                                | "USDC:ERC20"
                                | "USDC:Polygon"
                                | "USDC:Arbitrum"
                                | "BTC:Bitcoin"
                                | "ETH:Ethereum"
                        )
                    ),
                    BAD,
                )?;
            }
            settings["pairs"] = s["pairs"].clone();
        }
        "wise" => {
            for name in ["balance", "beneficiary", "account", "instructions"] {
                let value = string(s, name)?;
                plain(value, 160)?;
                settings[name] = json!(value);
            }
            ensure(
                local
                    || merchant.parse::<u64>().is_ok()
                        && string(s, "balance")?.parse::<u64>().is_ok(),
                BAD,
            )?;
        }
        "stripe" => {
            ensure(local || merchant.starts_with("acct_"), BAD)?;
        }
        _ => (),
    }
    let mut arg = json!({"expected":num(v,"expected")?,"enabled":v["enabled"].as_bool().ok_or(BAD)?,
 "kind":kind,"merchant":merchant,"environment":environment,"settings":settings});
    if kind == "balance" {
        return Ok(arg);
    }
    let api = Keys::load("PAYMENT_KEYS").ok_or(DOWN)?;
    let hooks = Keys::load("HOOK_KEYS").ok_or(DOWN)?;
    let key = env::var("PAYMENT_KEY_ID").map_err(|_| DOWN)?;
    if v.get("credential").is_some() || v.get("verifier").is_some() {
        let api_value = v["credential"].as_str().ok_or(BAD)?;
        let verifier = v["verifier"].as_str().ok_or(BAD)?;
        for val in [api_value, verifier] {
            ensure(
                (16..=8192).contains(&val.len()) && val.bytes().all(|b| b.is_ascii_graphic()),
                BAD,
            )?;
        }
        ensure(kind != "crypto" || api_value == verifier, BAD)?;
        arg["cipher"] = json!(api.seal(&key, &arg, "api", api_value).ok_or(DOWN)?);
        arg["verifier"] = json!(hooks.seal(&key, &arg, "hook", verifier).ok_or(DOWN)?);
        arg["key_id"] = json!(key);
    }
    Ok(arg)
}

pub(super) async fn execute(tx: &Tx, a: &Actor, cmd: &Command<'_>, op: &str) -> Result<V> {
    let mut data = cmd.body.clone();
    let global = a.can("commerce.global");
    match op {
        "wise.unmatched.read" => {
            ensure(global, DENY)?;
            let page = data
                .get("offset")
                .map(|v| {
                    v.as_str()
                        .and_then(|s| s.parse::<i32>().ok())
                        .filter(|n| *n >= 0)
                        .ok_or(BAD)
                })
                .transpose()?
                .unwrap_or(0);
            return repository::unmatched(tx, page).await;
        }
        "channels.read" | "channels.write" => {
            ensure(global, DENY)?;
            if op == "channels.write" {
                data = channel(&data)?;
            }
        }
        "wallet.adjust" => {
            ensure(global, DENY)?;
            data["key_hash"] = json!(hash(cmd.idempotency.ok_or(BAD)?));
            ensure(
                matches!(string(&data, "direction")?, "credit" | "debit"),
                BAD,
            )?;
        }
        "orders.propose" => {
            ensure(global, DENY)?;
            plain(string(&data, "evidence")?, 200)?;
            match string(&data, "action")? {
                "refund_post" | "refund_retry" | "refund_void" => {
                    string(&data, "refund_id")?
                        .parse::<uuid::Uuid>()
                        .map_err(|_| BAD)?;
                    if data["action"] == "refund_post" {
                        key(&data, "external_id")?;
                        let n = string(&data, "observed")?;
                        ensure(n.len() <= 15 && n.bytes().all(|b| b.is_ascii_digit()), BAD)?;
                    }
                }
                "close_returned" | "exception_returned" => {
                    key(&data, "external_id")?;
                }
                "close_unpaid" => {}
                _ => return Err(BAD),
            }
        }
        "wise.propose" => {
            ensure(global, DENY)?;
            plain(string(&data, "evidence")?, 200)?;
            ensure(id(string(&data, "transaction_id")?), BAD)?;
        }
        "wise.approve" | "wise.reject" | "orders.approve" | "orders.reject" => {
            ensure(global, DENY)?;
            let wise = op.starts_with("wise.");
            if !wise {
                plain(string(&data, "evidence")?, 200)?;
            }
            let rid = string(&data, "review_id")?
                .parse::<uuid::Uuid>()
                .map_err(|_| BAD)?
                .to_string();
            let detail =
                repository::admin_money(tx, "orders.detail", data.clone(), a, global).await?;
            let proposal = detail[if wise { "reviews" } else { "resolutions" }]
                .as_array()
                .ok_or(DOWN)?
                .iter()
                .find(|r| r["id"] == rid && r["state"] == "proposed")
                .ok_or(CONFLICT)?;
            ensure(proposal["proposer"] != a.name, DENY)?;
        }
        _ => (),
    }
    if matches!(op, "wallet.adjust" | "orders.refund" | "wise.propose") {
        let n = string(&data, "minor")?;
        ensure(n.len() <= 15 && n.bytes().all(|b| b.is_ascii_digit()), BAD)?;
    }
    repository::admin_money(tx, op, data, a, global).await
}
