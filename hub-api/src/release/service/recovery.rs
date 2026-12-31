use super::workflow::transition;
use super::*;
/// Only a fresh read-only observation (or two independent attestations after
/// physical fencing) can close uncertainty. No release lock is dropped here
/// on the strength of a timeout, a revocation, or a request alone.
pub(super) async fn resolve(tx: &Tx, r: &Release, a: &Actor, v: &V) -> Result<V> {
    a.require("deploy")?;
    ensure(matches!(key(v, "action")?, "inspect" | "fence"), CONFLICT)?;
    let old = tx.last_step(r.id).await?;
    let target = &r.plan["targets"][r.cursor as usize];
    let task = num(v, "task")?;
    ensure(
        task == old.id && old.state == "unknown" && target["host"] == old.host,
        CONFLICT,
    )?;
    tx.owns(r.id, &old.host, &old.service).await?;
    let h = tx.host(&old.host).await?;
    let action = key(v, "action")?;
    if action == "inspect" {
        a.authorize_host(&h, "deploy")?;
        let i = hosts::managed(tx, &h.id, &old.service).await?;
        ensure(
            i.rev == old.instance_rev && i.info["source"] == target["binding"],
            CONFLICT,
        )?;
        let id=tx.enqueue(Job{host:&h.id,actor:&a.name,op:"release_check",service:&old.service,
             args:json!({"binding":target["binding"],"prior_task":task,"previous":target["previous"],"desired":r.plan["info"]["digest"]}),
             deadline:now()+setting("RELEASE_SECONDS",900),rev:h.rev,instance_rev:i.rev,release:Some(r.id)}).await?;
        tx.transition(
            r.id,
            "running",
            r.cursor,
            json!({"action":action,"task":id,"for":task,"by":a.name,"at":now()}),
        )
        .await?;
        return Ok(json!({"id":r.id,"task":id,"state":"running"}));
    }
    ensure(action == "fence", CONFLICT)?;
    a.require("admin")?;
    ensure(
        h.revoked
            && old.deadline <= now()
            && v["isolated"] == true
            && v["host"] == h.id
            && v["service"] == old.service,
        CONFLICT,
    )?;
    let digest = string(v, "evidence_sha256")?;
    ensure(
        shared::digest(digest) && digest.bytes().any(|b| b != b'0'),
        BAD,
    )?;
    let proof = json!({"action":"fence","task":task,"by":a.name,"rev":h.rev,"host":h.id,"evidence":digest,"at":now()});
    let previous = r.history.as_array().and_then(|xs| xs.last());
    let confirmed = if let Some(p) = previous.filter(|p| {
        p["action"] == "fence" && p["task"] == task && p["rev"] == h.rev && p["evidence"] == digest
    }) {
        let other = tx.actor(key(p, "by")?).await?;
        ensure(
            other.name != a.name && other.scope.is_empty() && other.unrestricted(),
            DENY,
        )?;
        true
    } else {
        false
    };
    let state = if confirmed { "aborted" } else { "unknown" };
    transition(tx, r.id, state, r.cursor, proof).await?;
    Ok(json!({"id":r.id,"state":state,"requires_second_admin":!confirmed}))
}
pub(crate) async fn allowed(tx: &Tx, t: &Task, rid: i64) -> Result<()> {
    tx.owns(rid, &t.host, &t.service).await?;
    let r = tx.release(rid, false).await?;
    ensure(
        r.state == "running" && tx.last_step(rid).await?.id == t.id,
        CONFLICT,
    )
}
pub(crate) async fn current(tx: &Tx, t: &Task, rid: i64) -> Result<bool> {
    let r = tx.release(rid, true).await?;
    Ok(matches!(r.state.as_str(), "unknown" | "running")
        && tx.last_step(rid).await?.id == t.id
        && r.plan["targets"][r.cursor as usize]["host"] == t.host)
}
pub(crate) async fn observed(tx: &Tx, t: &Task, rid: i64, result: &V) -> Result<()> {
    let r = tx.release(rid, true).await?;
    let target = &r.plan["targets"][r.cursor as usize];
    let observed = &result["data"]["version"];
    let host = tx.host(&t.host).await?;
    let valid = t.state == "sent"
        && t.deadline > now()
        && host.rev == t.rev
        && !host.revoked
        && result["unknown"] != true
        && observed.is_string()
        && (observed == &target["previous"] || observed == &r.plan["info"]["digest"])
        && is_healthy(result, observed);
    let valid = if valid {
        match tx.instance(&t.host, &t.service, true).await {
            Ok(i)
                if i.adopted
                    && i.rev == t.instance_rev
                    && i.info["source"] == target["binding"] =>
            {
                tx.version(&i, observed).await?;
                true
            }
            Err(DOWN) => return Err(DOWN),
            _ => false,
        }
    } else {
        false
    };
    let state = if valid { "paused" } else { "unknown" };
    if !valid {
        tx.task_state(t.id, "unknown", Some(result.clone())).await?;
    }
    tx.transition(rid,state,r.cursor,json!({"task":t.id,"host":t.host,"action":"observed","at":now(),"verified":valid,"changed":valid&&observed==&r.plan["info"]["digest"],"actual":observed})).await
}
