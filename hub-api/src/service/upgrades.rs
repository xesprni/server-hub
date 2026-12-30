use super::*;
async fn schedule(tx: &Tx, a: &Actor, j: &Batch, rev: i64) -> Result<()> {
    let host = j.hosts.get(j.step as usize).ok_or(CONFLICT)?;
    let args = json!({"digest":j.digest,"version":j.version});
    let task = tx
        .enqueue(Job {
            host,
            actor: &a.name,
            op: "upgrade",
            service: "",
            args,
            deadline: now() + setting("TASK_SECONDS", 300),
            rev,
            instance_rev: 0,
            release: None,
        })
        .await?;
    tx.schedule_batch(j.id, task).await
}
pub(super) async fn manage(tx: &Tx, a: &Actor, v: &V, create: bool) -> Result<V> {
    a.require("upgrade")?;
    if !create {
        return tx.batches(a, before(v)).await;
    }
    let hosts = names(v, "hosts")?;
    ensure(
        !hosts.is_empty()
            && hosts.len() <= 30
            && hosts.len() == hosts.iter().collect::<std::collections::HashSet<_>>().len(),
        BAD,
    )?;
    let digest = string(v, "digest")?;
    ensure(shared::digest(digest), BAD)?;
    let fleet = tx.fleet(&hosts).await?;
    ensure(fleet.len() == hosts.len(), MISSING)?;
    for h in fleet.values() {
        a.authorize_host(h, "upgrade")?;
    }
    tx.serialize("ordered-upgrades").await?;
    ensure(!tx.overlapping_batch(&hosts).await?, CONFLICT)?;
    let rev = fleet[&hosts[0]].rev;
    let job = tx
        .new_batch(
            a.name.clone(),
            hosts,
            key(v, "version")?.into(),
            digest.into(),
        )
        .await?;
    schedule(tx, a, &job, rev).await?;
    Ok(json!({"id":job.id,"state":"running"}))
}
pub(super) async fn ack(tx: &Tx, host: &str, v: &V) -> Result<()> {
    let task = num(&v["upgrade"], "task")?;
    let Some(mut j) = tx.batch_for_task(host, task).await? else {
        return Ok(());
    };
    let ok = v["upgrade"]["state"] == "success" && v["version"] == j.version;
    j.step += 1;
    let next = j.hosts.get(j.step as usize);
    let state = if !ok {
        "failed"
    } else if next.is_some() {
        "running"
    } else {
        "success"
    };
    tx.record_upgrade(
        j.id,
        state,
        json!({"host":host,"task":task,"actual":v["version"],"ok":ok,"at":now()}),
    )
    .await?;
    if ok && let Some(next) = next {
        let res = async {
            let actor = tx.actor(&j.actor).await?;
            ensure(actor.scope.is_empty(), DENY)?;
            let h = hosts::check(tx, &actor, next, "upgrade").await?;
            schedule(tx, &actor, &j, h.rev).await
        }
        .await;
        match res {
            Err(DENY | AUTH | MISSING) => tx.upgrade_state(task, "denied").await?,
            other => other?,
        }
    }
    Ok(())
}
