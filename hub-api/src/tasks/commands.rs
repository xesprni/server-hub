use super::*;
pub(super) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    if op == "result" {
        return result(tx, a, num(v, "task_id")?).await;
    }
    enqueue(tx, a, key(v, "host")?, op, v).await
}
async fn result(tx: &Tx, a: &Actor, id: i64) -> Result<V> {
    let t = tx.task(id).await?;
    let cap = shared::task::capability(&t.op).ok_or(BAD)?;
    check(tx, a, &t.host, cap).await?;
    if matches!(cap, "read" | "write" | "logs") {
        ensure(
            managed(tx, &t.host, &t.service).await?.rev == t.instance_rev,
            DENY,
        )?;
    }
    ensure(a.name == t.actor || a.unrestricted(), DENY)?;
    Ok(json!({"id":id,"state":t.state,"result":t.result,"expired":t.deadline<=now()}))
}
async fn enqueue(tx: &Tx, a: &Actor, host: &str, op: &str, v: &V) -> Result<V> {
    let action = key(v, "op")?;
    let cap = shared::task::capability(action).ok_or(BAD)?;
    ensure(
        !matches!(cap, "deploy" | "upgrade")
            && !action.starts_with("verify_")
            && !action.starts_with("file_"),
        DENY,
    )?;
    if op == "file" {
        ensure(matches!(cap, "read" | "write"), BAD)?;
    }
    let h = check(tx, a, host, cap).await?;
    let service = v["service"].as_str().unwrap_or("");
    ensure(service.is_empty() || id(service), BAD)?;
    let mut args = v["args"].clone();
    let instance_rev = if matches!(cap, "read" | "write" | "control" | "logs") {
        let i = managed(tx, host, service).await?;
        if action == "list" && args.get("path").is_some() {
            ensure(shared::files::relative_file(string(&args, "path")?), BAD)?;
        }
        if matches!(action, "read" | "write") {
            ensure(shared::files::relative_file(string(&args, "path")?), BAD)?
        }
        if matches!(cap, "write" | "control") {
            ensure(!tx.locked(host, service).await?, CONFLICT)?;
            tx.no_uncertain_job(host, service).await?;
        }
        if action == "write" {
            ensure(
                args["body"].as_str().is_some_and(|s| s.len() <= 349528),
                BAD,
            )?;
        }
        if !args.is_object() {
            args = json!({})
        }
        args["binding"] = i.info["source"].clone();

        i.rev
    } else {
        0
    };
    tx.serialize(host).await?;
    ensure(
        tx.pending(host).await? < setting("MAX_PENDING_TASKS", 128) as u64,
        Error(Failure::Busy, "host queue full"),
    )?;
    let job = Job {
        actor: &a.name,
        host,
        op: action,
        service,
        args: args.clone(),
        deadline: now() + setting("TASK_SECONDS", 300),
        rev: h.rev,
        instance_rev,
        release: None,
    };
    let id = tx.enqueue(job).await?;
    inspection::remember(tx, id, &h, &args, action).await?;
    Ok(json!({"id":id,"url":format!("/tasks/{id}")}))
}
