use super::*;
pub(super) async fn check(tx: &Tx, a: &Actor, host: &str, cap: &str) -> Result<Host> {
    a.require(cap)?;
    let h = tx.host(host).await?;
    a.authorize_host(&h, cap)?;
    Ok(h)
}
pub(super) async fn managed(tx: &Tx, host: &str, service: &str) -> Result<Instance> {
    let i = tx.instance(host, service, false).await?;
    ensure(i.adopted, DENY)?;
    Ok(i)
}
fn present(h: Host) -> V {
    let mut data = json!(h);
    data["online"] = json!(
        h.seen
            .is_some_and(|seen| seen > now() - setting("OFFLINE_SECONDS", 90))
    );
    data
}
pub(super) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    match op {
        "groups" => {
            a.require("hosts")?;
            return tx.groups(a, after(v)).await;
        }
        "enroll" => {
            a.require("admin")?;
            let s = token();
            tx.enroll(
                key(v, "host")?,
                key(v, "group")?,
                hash(&s),
                now() + setting("ENROLL_SECONDS", 600),
            )
            .await?;
            return Ok(json!({"enrollment":s}));
        }
        "hosts" => {
            ensure(a.can("hosts") || a.can("monitor"), DENY)?;
            let rows = tx.hosts(a, v["after"].as_str().unwrap_or("")).await?;
            return Ok(V::Array(
                rows.into_iter()
                    .filter_map(|h| {
                        if a.can("hosts") {
                            Some(present(h))
                        } else {
                            a.authorize_host(&h, "monitor")
                                .ok()
                                .map(|_| json!({"id":h.id,"grp":h.grp}))
                        }
                    })
                    .collect(),
            ));
        }
        "result" => return result(tx, a, num(v, "task_id")?).await,
        _ => (),
    }
    let host = key(v, "host")?;
    match op {
        "host" if !a.can("hosts") => {
            let h = check(tx, a, host, "monitor").await?;
            return Ok(json!({"id":h.id,"grp":h.grp,"rules":{"probes":h.rules["probes"]}}));
        }
        "host" => return Ok(present(check(tx, a, host, "hosts").await?)),
        "policy" => {
            let h = check(tx, a, host, "admin").await?;
            let caps = names(v, "policy")?;
            ensure(caps.iter().all(|c| h.caps.contains(c)), DENY)?;
            tx.set_policy(host, caps, None).await?;
        }
        "moveHost" => {
            a.require("admin")?;
            tx.reassign(host, key(v, "group")?).await?;
        }
        "revoke" => {
            a.require("admin")?;
            tx.revoke(host).await?;
            tx.expire_deployments(Some(host), now()).await?;
        }
        "instances" => {
            check(tx, a, host, "hosts").await?;
            return Ok(json!(tx.instances(host, after(v)).await?));
        }
        "preview" | "adopt" => {
            check(tx, a, host, "adopt").await?;
            let service = key(v, "service")?;
            let i = tx.instance(host, service, true).await?;
            let mut data = json!(i);
            let mut nodes = tx
                .linked_nodes(&[host.to_owned()], service)
                .await?
                .remove(host)
                .unwrap_or_default();
            nodes.sort();
            data["nodes"] = json!(nodes);
            let fingerprint = hash(data.to_string());
            if op == "preview" {
                return Ok(json!({"fingerprint":fingerprint,"instance":data}));
            }
            ensure(fingerprint == string(v, "fingerprint")?, CONFLICT)?;
            tx.adopt(host, service, v["adopted"].as_bool().ok_or(BAD)?)
                .await?;
        }
        "task" | "file" => return enqueue(tx, a, host, op, v).await,
        _ => return Err(MISSING),
    }
    Ok(json!({"ok":true}))
}
async fn result(tx: &Tx, a: &Actor, id: i64) -> Result<V> {
    let t = tx.task(id).await?;
    let cap = shared::capability(&t.op).ok_or(BAD)?;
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
    let cap = shared::capability(action).ok_or(BAD)?;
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
            ensure(shared::relative_file(string(&args, "path")?), BAD)?;
        }
        if matches!(action, "read" | "write") {
            ensure(shared::relative_file(string(&args, "path")?), BAD)?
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
