//! Resolve uncertain non-release writes from a fresh, non-mutating Agent observation.
//! Evidence is deliberately smaller than the original request and contains no file bytes.
use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
pub(crate) fn mutation(op: &str) -> bool {
    matches!(op, "write" | "file_finish" | "start" | "stop" | "restart")
}
pub(super) async fn remember(tx: &Tx, id: i64, h: &Host, args: &V, op: &str) -> Result<()> {
    if !mutation(op) {
        return Ok(());
    }
    let mut proof = json!({"binding":args["binding"],"generation":h.generation});
    if matches!(op, "write" | "file_finish") {
        let expected = if op == "write" {
            hash(
                STANDARD
                    .decode(args["body"].as_str().ok_or(BAD)?)
                    .map_err(|_| BAD)?,
            )
        } else {
            string(args, "digest")?.to_owned()
        };
        let old = args["version"].as_str().ok_or(BAD)?;
        ensure(old.is_empty() || shared::digest(old), BAD)?;
        proof["path"] = args["path"].clone();
        proof["after"] = json!(expected);
        proof["before"] = json!(old);
    }
    tx.evidence(id, proof).await
}
async fn validate(tx: &Tx, h: &Host, t: &Task, a: &Actor) -> Result<()> {
    ensure(
        a.scope.is_empty() && (t.actor == a.name || a.unrestricted()),
        DENY,
    )?;
    let capability = shared::task::capability(&t.op).ok_or(BAD)?;
    a.authorize_host(h, capability)?;
    if capability == "write" {
        a.authorize_host(h, "read")?;
    }
    let i = hosts::managed(tx, &h.id, &t.service).await?;
    ensure(
        t.release.is_none()
            && mutation(&t.op)
            && t.state == "unknown"
            && t.host == h.id
            && t.instance_rev == i.rev
            && t.evidence["generation"] == h.generation
            && t.evidence["binding"].is_string()
            && i.info["source"] == t.evidence["binding"]
            && !tx.locked(&h.id, &t.service).await?,
        CONFLICT,
    )
}
pub(super) async fn request(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    let id = num(v, "task_id")?;
    if op == "fenceTask" {
        a.require("admin")?;
    } else {
        ensure(
            a.scope.is_empty() && (a.can("control") || a.can("write")),
            DENY,
        )?;
    }
    let snapshot = tx.task(id).await?;
    ensure(a.unrestricted() || snapshot.actor == a.name, DENY)?;
    let h = tx.host(&snapshot.host).await?;
    if op != "fenceTask" {
        a.group(&h.grp)?;
        a.authorize_host(&h, shared::task::capability(&snapshot.op).ok_or(DENY)?)?;
    }
    let t = tx.lock_task(&h.id, id).await?;
    ensure(
        mutation(&t.op) && t.release.is_none() && t.state == "unknown",
        CONFLICT,
    )?;
    if op == "fenceTask" {
        return fence(tx, a, &h, &t, v).await;
    }
    validate(tx, &h, &t, a).await?;
    let mut args = t.evidence.clone();
    args["challenge"] = json!(token());
    args["prior"] = json!(id);
    args["action"] = json!(t.op);
    let check = if matches!(t.op.as_str(), "write" | "file_finish") {
        "verify_write"
    } else {
        "verify_control"
    };
    let task = tx
        .enqueue(Job {
            host: &h.id,
            actor: &a.name,
            op: check,
            service: &t.service,
            args,
            deadline: now() + setting("TASK_SECONDS", 300),
            rev: h.rev,
            instance_rev: t.instance_rev,
            release: None,
        })
        .await?;
    tx.verifying(task, id).await?;
    Ok(json!({"id":task,"url":format!("/tasks/{task}"),"state":"queued"}))
}
pub(crate) async fn permitted(tx: &Tx, h: &Host, check: &Task, a: &Actor) -> Result<()> {
    let t = tx.task(check.verifies.ok_or(BAD)?).await?;
    ensure(
        check.service == t.service
            && check.args["prior"] == t.id
            && check.rev == h.rev
            && check.deadline > now(),
        CONFLICT,
    )?;
    validate(tx, h, &t, a).await
}
pub(crate) async fn finish(tx: &Tx, h: &Host, check: &Task, result: &V) -> Result<()> {
    let prior = check.verifies.ok_or(BAD)?;
    let t = tx.lock_task(&h.id, prior).await?;
    let data = &result["data"];
    let op = match t.op.as_str() {
        "write" | "file_finish" => matches!(data["observed"].as_str(), Some("before" | "after")),
        "start" | "restart" | "stop" => {
            data["samples"] == 2 && matches!(data["observed"].as_str(), Some("running" | "stopped"))
        }
        _ => false,
    };
    let ok = check.state == "sent"
        && result["ok"] == true
        && result["unknown"] != true
        && data["prior"] == prior
        && data["challenge"].is_string()
        && data["challenge"] == check.args["challenge"]
        && op;
    let permission = async {
        let a = tx.actor(&check.actor).await?;
        permitted(tx, h, check, &a).await
    }
    .await;
    if permission == Err(DOWN) {
        return Err(DOWN);
    }
    let verified = ok && permission.is_ok();
    let receipt = if verified {
        json!({"ok":true,"observed":data["observed"],"prior":prior})
    } else {
        json!({"ok":false,"error":"insufficient or stale observation"})
    };
    tx.task_state(
        check.id,
        if verified { "success" } else { "failed" },
        Some(receipt),
    )
    .await?;
    if verified {
        // A stable observation resolves uncertainty, not the historical cause of a restart.
        let applied = match t.op.as_str() {
            "start" => json!(data["observed"] == "running"),
            "stop" => json!(data["observed"] == "stopped"),
            "write" | "file_finish" => json!(data["observed"] == "after"),
            _ => V::Null,
        };
        tx.task_state(
            prior,
            "resolved",
            Some(json!({"inspection":check.id,"observed":data["observed"],"applied":applied,"at":now()})),
        )
        .await?;
        if t.op == "file_finish" {
            tx.transfer_result(
                prior,
                if data["observed"] == "after" {
                    "complete"
                } else {
                    "failed"
                },
                None,
            )
            .await?
        }
    }
    tx.audit(Audit {
        actor: &check.actor,
        action: &check.op,
        target: &format!("{}/{prior}", h.id),
        result: if verified { 200 } else { 409 },
        request_id: None,
    })
    .await
}
// Recovery for a physically isolated identity, including old rows without a trusted checkpoint.
async fn fence(tx: &Tx, a: &Actor, h: &Host, t: &Task, v: &V) -> Result<V> {
    a.require("admin")?;
    ensure(
        h.revoked
            && t.deadline <= now()
            && v["isolated"] == true
            && v["host"] == h.id
            && v["service"] == t.service,
        CONFLICT,
    )?;
    let digest = string(v, "evidence_sha256")?;
    ensure(
        shared::digest(digest) && digest.bytes().any(|b| b != b'0'),
        BAD,
    )?;
    let mut evidence = t.evidence.clone();
    let first = &evidence["fence"];
    if first["digest"] == digest && first["rev"] == h.rev {
        let other = tx.actor(key(first, "by")?).await?;
        ensure(
            other.unrestricted() && other.scope.is_empty() && other.name != a.name,
            DENY,
        )?;
        tx.task_state(
            t.id,
            "resolved",
            Some(json!({"fenced":true,"at":now(),"by":a.name})),
        )
        .await?;
        if t.op == "file_finish" {
            tx.transfer_result(t.id, "failed", None).await?
        }
        return Ok(json!({"state":"resolved"}));
    }
    evidence["fence"] = json!({"digest":digest,"rev":h.rev,"by":a.name,"at":now()});
    tx.evidence(t.id, evidence).await?;
    Ok(json!({"state":"unknown","requires_second_admin":true}))
}
