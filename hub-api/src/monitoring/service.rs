use super::*;
use crate::{
    monitoring::domain::metrics::{summarize, validate_rule},
    monitoring::integration::mail::Sender,
};
pub(crate) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    if op == "notifications" {
        a.require("monitor")?;
        return tx.notifications(a, before(v), after(v)).await;
    }
    let host = key(v, "host")?;
    let h = if matches!(op, "rules" | "setProbes") {
        a.require("rules")?;
        let h = tx.host_for_update(host).await?;
        a.authorize_host(&h, "rules")?;
        if v.get("revision").is_some() {
            ensure(
                num(v, "revision")? == h.monitor_rev,
                conflict("rules changed, reload before saving"),
            )?;
        }
        h
    } else {
        hosts::check(tx, a, host, "monitor").await?
    };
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
                h.rules.clone()
            } else {
                v["rules"].clone()
            };
            if op == "setProbes" {
                rules["probes"] = v["probes"].clone();
            }
            if let Some(t) = rules.get_mut("traffic") {
                ensure(
                    (1..=31).contains(&num(t, "reset")?)
                        && num(t, "limit")? <= 9_007_199_254_740_991
                        && t["adjust"]
                            .as_i64()
                            .is_some_and(|n| n.unsigned_abs() <= 9_007_199_254_740_991),
                    BAD,
                )?;
                if let Some(w) = t.get("warning") {
                    ensure(w.as_i64().is_some_and(|n| (1..=100).contains(&n)), BAD)?;
                }
                let old = &h.rules["traffic"];
                if old["adjust"] != t["adjust"] || old["reset"] != t["reset"] || t["renew"] == true
                {
                    t["asOf"] = json!(now());
                } else {
                    t["asOf"] = old["asOf"].clone();
                }
                t.as_object_mut().ok_or(BAD)?.remove("renew");
            }
            if let Some(asset) = rules.get("asset") {
                crate::monitoring::domain::metrics::validate_asset(asset)?;
            }
            validate_rule(&rules)?;
            if rules.get("resources").is_some() {
                let resources = names(&rules, "resources")?;
                ensure(
                    resources.len() <= 8
                        && resources.iter().all(|s| {
                            matches!(
                                s.as_str(),
                                "memory"
                                    | "gpu"
                                    | "rx"
                                    | "tx"
                                    | "load"
                                    | "disk"
                                    | "processes"
                                    | "connections"
                            )
                        }),
                    BAD,
                )?;
            }
            if let Some(targets) = rules.get("targets") {
                let entries = targets.as_object().ok_or(BAD)?;
                ensure(entries.len() <= 40, BAD)?;
                for (k, r) in entries {
                    ensure(id(k), BAD)?;
                    validate_rule(r)?;
                }
            }
            if rules.get("probes").is_some() {
                let probes = names(&rules, "probes")?;
                ensure(
                    probes.len() <= 27
                        && probes.iter().all(|p| {
                            !matches!(p.as_str(), "host" | "offline")
                                && !p.starts_with("svc-")
                                && !p.starts_with("resource-")
                        })
                        && probes
                            .iter()
                            .collect::<std::collections::HashSet<_>>()
                            .len()
                            == probes.len(),
                    BAD,
                )?;
            }
            ensure(rules.to_string().len() < 32000, BAD)?;
            tx.set_rules(host, rules).await?;
            Ok(json!({"state":"pending"}))
        }
        "ruleList" => {
            Ok(json!({"rules":h.rules,"revision":h.monitor_rev,"synced":h.synced==h.monitor_rev}))
        }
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
        "metrics" => tx.hourly(host, source, from, until).await,
        "incidents" => tx.incidents(host, before(v), after(v)).await,
        _ => Err(MISSING),
    }
}
