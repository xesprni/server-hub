use super::*;
use std::collections::HashSet;
impl Hub {
    pub async fn register(&self, credential: String, v: &V) -> Result<V> {
        let control = token();
        let monitor = token();
        let registration = RegisteredAgent {
            enrollment: credential,
            control: hash(&control),
            monitor: hash(&monitor),
            caps: names(v, "caps")?,
            os: key(v, "os")?,
            arch: key(v, "arch")?,
            version: key(v, "version")?,
        };
        let tx = self.store.begin().await?;
        let host = tx.register(registration).await?;
        tx.commit().await?;
        Ok(json!({"host":host,"secret":control,"monitor":monitor}))
    }
    pub async fn poll(&self, credential: &str, v: &V) -> Result<V> {
        let tx = self.store.begin().await?;
        let h = tx
            .heartbeat(credential, v["version"].as_str().filter(|s| id(s)))
            .await?;
        self.authenticated(credential)?;
        if v.get("caps").is_some() {
            let caps = names(v, "caps")?;
            if caps != h.caps {
                let permits = h
                    .policy
                    .into_iter()
                    .filter(|p| caps.contains(p))
                    .collect::<Vec<_>>();
                tx.set_policy(&h.id, permits.clone(), Some(caps)).await?;
                tx.commit().await?;
                return Ok(json!({"policy":permits}));
            }
        }
        if let Some(lost) = v["monitor_unreachable"].as_bool()
            && lost != h.monitor_unreachable
            && h.caps.iter().any(|p| p == "monitor")
            && h.policy.iter().any(|p| p == "monitor")
        {
            tx.transport_state(&h.id, lost).await?;
            tx.ingest(vec![json!({"id":uuid::Uuid::new_v4(),"host":h.id,"generation":h.generation,"at":now(),
 "source":"monitor-transport","status":if lost{"interrupted"}else{"recovered"},"recipient":"default",
 "priority":"critical","muted":false,"channels":["inbox","smtp"]})]).await?;
        }
        let mut out = json!({"policy":h.policy});
        if v["spooled"] == true {
            out["active_transfers"] = json!(tx.active_parts(&h.id).await?);
        }
        if v["upgrade"].is_object() {
            upgrades::ack(&tx, &h.id, v).await?
        }
        if v["trial"] != true
            && let Some(t) = tx.next_task(&h.id).await?
        {
            match allowed(&tx, &h, &t).await {
                Ok(()) => {
                    tx.task_state(t.id, "sent", None).await?;
                    out["task"] = json!(shared::Task {
                        id: t.id,
                        protocol: shared::PROTOCOL,
                        deadline: t.deadline,
                        op: t.op,
                        service: t.service,
                        args: t.args,
                        adopted: t.instance_rev > 0
                    });
                }
                Err(e) if e != DOWN => {
                    let message = if t.deadline <= now() { "expired" } else { e.1 };
                    let unknown = t.state == "sent" || t.op == "release_check";
                    let state = if unknown { "unknown" } else { "denied" };
                    tx.task_state(t.id, state, Some(json!({"ok":false,"error":message})))
                        .await?;
                    if let Some(rid) = t.release {
                        let r = tx.release(rid, true).await?;
                        if tx.last_step(rid).await?.id == t.id {
                            tx.transition(rid,rollout::interrupted_state(&t.op,unknown),r.cursor,json!({"host":h.id,"task":t.id,"unknown":unknown,"reason":message,"at":now()})).await?;
                        }
                    }
                    if t.op.starts_with("file_") {
                        tx.transfer_result(t.id, "failed", None).await?;
                    }
                    if !unknown && t.op == "upgrade" {
                        tx.upgrade_state(t.id, "denied").await?;
                    }
                }
                Err(e) => return Err(e),
            }
        }
        tx.commit().await?;
        Ok(out)
    }
    pub async fn receipt(&self, credential: &str, v: &V) -> Result<bool> {
        let id = num(v, "id")?;
        let result = &v["result"];

        let tx = self.store.begin().await?;
        let h = tx.heartbeat(credential, None).await?;
        self.authenticated(credential)?;
        let t = tx.lock_task(&h.id, id).await?;
        // Only a live dispatch may apply a result. A replay still authenticates the
        // host and its ownership, but cannot resurrect cleared arguments or effects.
        if t.state != "sent" {
            let staged = if t.op == "upgrade"
                && t.state == "success"
                && t.result.as_ref() == Some(result)
                && result["data"]["staged"].is_string()
            {
                match allowed(&tx, &h, &t).await {
                    Ok(()) => tx
                        .batch_for_task(&h.id, t.id)
                        .await?
                        .is_some_and(|j| result["data"]["staged"] == j.version),
                    Err(DOWN) => return Err(DOWN),
                    Err(_) => false,
                }
            } else {
                false
            };
            tx.commit().await?;
            return Ok(staged);
        }
        if t.verifies.is_some() {
            inspection::finish(&tx, &h, &t, result).await?;
            tx.commit().await?;
            return Ok(false);
        }
        if let Err(e) = allowed(&tx, &h, &t).await {
            if e == DOWN {
                return Err(e);
            }
            let uncertain = t.release.is_some() || inspection::mutation(&t.op);
            tx.task_state(id,if uncertain {"unknown"}else{"denied"},Some(json!({"unknown":uncertain,"ok":false,"error":"dispatch expired or authorization changed"}))).await?;
            if let Some(rid) = t.release
                && release::recovery::current(&tx, &t, rid).await?
            {
                let r = tx.release(rid, true).await?;
                tx.transition(
                    rid,
                    "unknown",
                    r.cursor,
                    json!({"task":id,"host":h.id,"unknown":true,"at":now()}),
                )
                .await?;
            }
            if t.op == "upgrade" {
                tx.upgrade_state(id, "denied").await?;
            }
            tx.commit().await?;
            return Ok(false);
        }
        let normalized = transfers::checked_receipt(&t, result);
        let result = &normalized;
        let ok = result["ok"].as_bool().ok_or(BAD)?;
        if let Some(rid) = t.release
            && !release::recovery::current(&tx, &t, rid).await?
        {
            tx.commit().await?;
            return Ok(false);
        }
        let staged = t.op == "upgrade"
            && ok
            && result["unknown"] != true
            && result["data"]["staged"].is_string()
            && result["data"]["staged"] == t.args["version"];
        let state = if result["unknown"] == true {
            "unknown"
        } else if ok {
            "success"
        } else {
            "failed"
        };
        tx.task_state(id, state, Some(result.clone())).await?;
        tx.audit(Audit {
            actor: &t.actor,
            action: &t.op,
            target: &format!("{}/{id}", h.id),
            result: if ok { 200 } else { 422 },
            request_id: None,
        })
        .await?;
        if !ok && t.op == "upgrade" {
            tx.upgrade_state(id, "failed").await?;
        }
        if t.op.starts_with("file_") {
            transfers::receipt(&tx, &t, result).await?
        }
        if ok && t.op == "discover" {
            let data = &result["data"];
            let items = inventory(&data["instances"])?;
            tx.inventory(&h.id, data["engines"].clone(), items).await?;
        }
        if let Some(rid) = t.release {
            if t.op == "release_check"
                || t.state == "unknown"
                || t.deadline <= now()
                || h.rev != t.rev
            {
                release::recovery::observed(&tx, &t, rid, result).await?;
            } else if state == "unknown" {
                let r = tx.release(rid, true).await?;
                tx.transition(
                    rid,
                    "unknown",
                    r.cursor,
                    json!({"task":id,"host":h.id,"at":now(),"unknown":true}),
                )
                .await?
            } else {
                release::advance(&tx, rid, &t, result).await?
            }
        }
        tx.commit().await?;
        Ok(staged)
    }
}
fn inventory(v: &V) -> Result<&[V]> {
    let items = v.as_array().ok_or(BAD)?;
    ensure(items.len() <= 500, BAD)?;
    let mut seen = HashSet::new();
    for item in items {
        ensure(seen.insert(key(item, "id")?), BAD)?;
    }
    Ok(items)
}
async fn allowed(tx: &Tx, h: &Host, t: &Task) -> Result<()> {
    let a = tx.actor(&t.actor).await?;
    let cap = shared::capability(&t.op).ok_or(BAD)?;
    a.authorize_host(h, cap)?;
    ensure(t.deadline > now() && t.rev == h.rev, CONFLICT)?;
    if t.instance_rev != 0 {
        ensure(
            hosts::managed(tx, &h.id, &t.service).await?.rev == t.instance_rev,
            CONFLICT,
        )?;
    }
    if t.verifies.is_some() {
        inspection::permitted(tx, h, t, &a).await?;
    }
    if t.op.starts_with("file_") {
        ensure(tx.transfer_open(t.id).await?, CONFLICT)?;
    }
    if let Some(rid) = t.release {
        release::recovery::allowed(tx, t, rid).await?;
        if t.op != "release_check" {
            release::valid(tx, rid, &a).await?
        }
    } else {
        ensure(a.scope.is_empty(), DENY)?;
        if matches!(cap, "write" | "control") {
            tx.instance(&h.id, &t.service, true).await?;
            if t.verifies.is_none() {
                tx.no_uncertain_job(&h.id, &t.service).await?;
            }
            ensure(!tx.locked(&h.id, &t.service).await?, CONFLICT)?;
        }
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn duplicate_instances_are_ambiguous() {
        assert!(inventory(&json!([{"id":"api"},{"id":"api"}])).is_err());
        assert!(inventory(&json!([{"id":"api"},{"id":"db"}])).is_ok())
    }
}
