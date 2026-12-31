use super::*;
use crate::{
    domain::metrics::{summarize, validate_rule},
    integration::{
        mail::Sender,
        worker::{recent, worker},
    },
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
                crate::domain::metrics::validate_asset(asset)?;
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

pub(crate) fn remote(c: &Command<'_>) -> bool {
    matches!(
        c.operation,
        "overview" | "fleetTicket" | "trends" | "ticket" | "capacity" | "monitorSettings"
    ) || c.operation == "metrics" && c.body["step"] == "5m"
}
impl Hub {
    pub(crate) async fn remote(&self, c: Command<'_>) -> Result<V> {
        let op = c.operation;
        let tx = self.store.begin().await?;
        if matches!(op, "ticket" | "fleetTicket") {
            tx.serialize(c.credential).await?;
        }
        let actor = tx.identify(c.credential, false).await?;
        self.authenticated(c.credential)?;
        let outcome = self.remote_request(tx, &actor, &c).await;
        self.store
            .audit(Audit {
                actor: &actor.name,
                action: op,
                target: c.target,
                request_id: Some(c.request_id),
                result: outcome.as_ref().map_or_else(|e| e.0.code(), |_| 200),
            })
            .await?;
        outcome
    }
    async fn remote_request(&self, tx: Tx, a: &Actor, c: &Command<'_>) -> Result<V> {
        ensure(a.scope.is_empty(), DENY)?;
        ensure(c.idempotency.is_none(), BAD)?;
        let v = c.body;
        if c.operation == "fleetTicket" {
            return self.fleet_ticket(tx, a, c).await;
        }
        if c.operation == "overview" {
            return self.overview(tx, a, c).await;
        }
        if c.operation == "monitorSettings" {
            a.require("admin")?;
            let window = num(v, "window")?;
            let retention = num(v, "retention")?;
            ensure(
                window >= 60 && 3600 % window == 0 && (1..=365).contains(&retention),
                BAD,
            )?;
            let rev = tx.invalidate("settings", "global").await?;
            let desired =
                json!({"window":window,"retention":retention,"revision":rev,"pending":true});
            tx.save_settings(&desired).await?;
            tx.commit().await?;
            return self.apply_settings(desired).await;
        }
        let host = key(v, "host")?;
        let generation = hosts::check(&tx, a, host, "monitor").await?.generation;
        if c.operation == "trends" {
            let from = num(v, "from")?;
            let until = num(v, "until")?;
            ensure(
                until > from && until - from <= 366 * 86400 && until <= now() + 120,
                BAD,
            )?;
            if until - from > 86400 {
                return tx.trends(host, generation, from, until).await;
            }
        }
        let mut payload = if c.operation == "ticket" {
            tx.ticket_context(a, host, c.credential).await?
        } else {
            json!({"host":host,"global":a.unrestricted()})
        };
        payload["generation"] = json!(generation);
        tx.commit().await?;
        let data = match c.operation {
            "ticket" => worker("ticket", &payload).await?,
            "trends" => {
                let rows =
                    recent(host, generation, num(v, "from")?, num(v, "until")?, None).await?;
                let mut result = vec![];
                for r in rows {
                    let mut detail = r["detail"]
                        .as_str()
                        .and_then(|s| serde_json::from_str::<V>(s).ok())
                        .filter(V::is_object)
                        .unwrap_or_else(|| json!({}));
                    let n = detail["valid"]
                        .as_f64()
                        .unwrap_or_else(|| r["n"].as_f64().unwrap_or(0.));
                    let value = r["total"].as_f64().filter(|_| n > 0.).map(|v| v / n);
                    detail["valid"] = json!(n);
                    for k in ["n", "peak", "failed"] {
                        detail[k] = r[k].clone()
                    }
                    result.push(
                        json!({"at":r["at"],"source":r["source"],"value":value,"detail":detail}),
                    );
                }
                V::Array(result)
            }
            "capacity" => worker("usage", &payload).await?,
            _ => {
                let until = v["until"].as_i64().unwrap_or_else(now);
                let from = v["from"].as_i64().unwrap_or(until.saturating_sub(86400));
                let source = v["source"].as_str().unwrap_or("host");
                ensure(id(source) && from >= 0 && until > from, BAD)?;
                json!(recent(host, generation, from, until, Some(source)).await?)
            }
        };
        let tx = self.store.begin().await?;
        let current = tx.identify(c.credential, false).await?;
        ensure(
            hosts::check(&tx, &current, host, "monitor")
                .await?
                .generation
                == generation,
            DENY,
        )?;
        ensure(
            current.scope.is_empty() && current.unrestricted() == a.unrestricted(),
            DENY,
        )?;
        tx.commit().await?;
        Ok(data)
    }
    pub(crate) async fn apply_settings(&self, input: V) -> Result<V> {
        let accepted = worker("settings", &input).await?;
        ensure(accepted["revision"] == input["revision"], CONFLICT)?;
        let tx = self.store.begin().await?;
        ensure(
            tx.settings()
                .await?
                .is_some_and(|s| s["revision"] == input["revision"]),
            CONFLICT,
        )?;
        tx.save_settings(&accepted).await?;
        tx.commit().await?;
        Ok(accepted)
    }
    pub(crate) async fn flush_access(&self) -> Result<()> {
        let events = self.store.invalidations().await?;
        if !events.is_empty() {
            let r = worker("revoke-live", &json!({"events":events})).await?;
            ensure(r["ok"] == true, DOWN)?;
            self.store
                .acknowledge(
                    events
                        .iter()
                        .map(|v| num(v, "id"))
                        .collect::<Result<Vec<_>>>()?,
                )
                .await?;
        }
        Ok(())
    }
}
pub fn access_changed(s: Hub, revoked: bool) {
    if std::env::var("MONITOR_URL").is_ok() {
        tokio::spawn(async move {
            if revoked {
                let cfg = s.clone();
                tokio::spawn(async move {
                    if let Err(e) = cfg.push_monitor().await {
                        eprintln!("credential revocation retry: {e}")
                    }
                });
            }
            if let Err(e) = s.flush_access().await {
                eprintln!("monitor revocation retry: {e}")
            }
        });
    }
}
