use super::*;
use crate::{
    domain::metrics::{summarize, validate_rule},
    integration::{
        mail::Sender,
        worker::{recent, worker},
    },
};
pub(super) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    if op == "notifications" {
        a.require("monitor")?;
        return tx.notifications(a).await;
    }
    if op == "monitorSettings" {
        a.require("admin")?;
        let window = num(v, "window")?;
        let retention = num(v, "retention")?;
        ensure(
            window >= 60 && 3600 % window == 0 && (1..=365).contains(&retention),
            BAD,
        )?;
        let settings = worker("settings", &json!({"window":window,"retention":retention})).await?;
        tx.save_settings(&settings).await?;
        return Ok(settings);
    }
    let host = key(v, "host")?;
    let h = hosts::check(
        tx,
        a,
        host,
        if matches!(op, "rules" | "setProbes") {
            "rules"
        } else {
            "monitor"
        },
    )
    .await?;
    let until = v["until"].as_i64().unwrap_or_else(now);
    let from = v["from"].as_i64().unwrap_or(until.saturating_sub(86400));
    ensure(
        from >= 0 && until > from && until - from <= 366 * 86400,
        BAD,
    )?;
    let source = v["source"].as_str().unwrap_or("host");
    match op {
        "channels" => Ok(
            json!({"inbox":true,"independent":["webhook","telegram"],"smtp_configured":Sender::configured()}),
        ),
        "probes" => Ok(h.rules["probes"].clone()),
        "setProbes" | "rules" => {
            let mut rules = if op == "setProbes" {
                h.rules
            } else {
                v["rules"].clone()
            };
            if op == "setProbes" {
                rules["probes"] = v["probes"].clone();
            }
            validate_rule(&rules)?;
            if let Some(targets) = rules.get("targets") {
                let entries = targets.as_object().ok_or(BAD)?;
                ensure(entries.len() <= 40, BAD)?;
                for (k, r) in entries {
                    ensure(id(k), BAD)?;
                    validate_rule(r)?;
                }
            }
            if rules.get("probes").is_some() {
                names(&rules, "probes")?;
            }
            ensure(rules.to_string().len() < 32000, BAD)?;
            tx.set_rules(host, rules).await?;
            Ok(json!({"state":"pending"}))
        }
        "ruleList" => Ok(json!({"rules":h.rules,"synced":h.synced==h.rev})),
        "summary" => {
            ensure(
                from % 3600 == 0 && until % 3600 == 0 && until <= now() / 3600 * 3600,
                BAD,
            )?;
            summarize(
                source,
                from,
                until,
                tx.timeline(host, source, from, until).await?,
            )
        }
        "metrics" if v["step"] == "5m" => Ok(json!(
            recent(&[host.to_string()], from, until, Some(source)).await?
        )),
        "metrics" => tx.hourly(host, source, from, until).await,
        "incidents" => tx.incidents(host).await,
        "capacity" => worker("usage", &json!({"host":host})).await,
        "ticket" => worker("ticket", &json!({"host":host})).await,
        _ => Err(MISSING),
    }
}
