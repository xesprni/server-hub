use super::*;
async fn enqueue(tx: &Tx, rid: i64, plan: &V, actor: &str, index: i32, back: bool) -> Result<()> {
    let t = &plan["targets"][index as usize];
    let settings = &plan["settings"];
    let args = json!({"info":plan["info"],"requires_probe":t["nodes"].as_array().is_some_and(|ns|!ns.is_empty()),"binding":t["binding"],"previous":t["previous"],"release":rid,"exception":plan["exception"],"grace":settings["grace"],"timeout":settings["timeout"]});
    tx.enqueue(Job {
        host: key(t, "host")?,
        actor,
        op: if back { "rollback" } else { "deploy" },
        service: key(settings, "service")?,
        args,
        deadline: now() + setting("RELEASE_SECONDS", 900),
        rev: num(t, "rev")?,
        instance_rev: num(t, "instance_rev")?,
        release: Some(rid),
    })
    .await?;
    Ok(())
}
async fn lock(tx: &Tx, rid: i64, plan: &V) -> Result<()> {
    tx.acquire(
        rid,
        string(plan, "scope")?,
        key(&plan["settings"], "service")?,
        target_names(plan)?,
    )
    .await
}
pub(super) async fn start(tx: &Tx, a: &Actor, mut plan: V, v: &V) -> Result<V> {
    if plan["exception"] == true {
        let r = v
            .get("recovery")
            .ok_or(conflict("recovery plan and exception approval required"))?;
        plan["recovery"] = json!({"owner":string(r,"owner")?,"steps":string(r,"steps")?,"verify":string(r,"verify")?})
    }
    let state = if plan["settings"]["mode"] == "approval" || plan["exception"] == true {
        "pending"
    } else {
        "running"
    };
    let rid = tx
        .new_release(
            string(&plan, "scope")?.into(),
            a.name.clone(),
            num(&plan, "artifact")?,
            &plan,
            state,
        )
        .await?;
    if state == "running" {
        lock(tx, rid, &plan).await?;
        enqueue(tx, rid, &plan, &a.name, 0, false).await?
    }
    Ok(json!({"id":rid,"state":state,"artifact":plan["artifact"]}))
}
async fn transition(tx: &Tx, rid: i64, state: &str, index: i32, entry: V) -> Result<()> {
    tx.transition(rid, state, index, entry).await?;
    if matches!(state, "success" | "partial" | "reverted" | "aborted") {
        tx.unlock(rid).await?;
    }
    Ok(())
}
pub(crate) async fn advance(tx: &Tx, rid: i64, t: &Task, out: &V) -> Result<()> {
    let r = tx.release(rid, true).await?;
    let plan = &r.plan;
    let index = r.cursor;
    let back = t.op == "rollback";
    let expected = if back {
        &plan["targets"][index as usize]["previous"]
    } else {
        &plan["info"]["digest"]
    };
    let ok = is_healthy(out, expected);
    let strategy = if plan["exception"] == true || out["unchanged"] == true {
        "manual"
    } else {
        key(&plan["settings"], "strategy")?
    };
    let (mut state, n, undo) = next(
        strategy,
        ok,
        back,
        index,
        plan["targets"].as_array().ok_or(BAD)?.len() as i32,
    );
    if state == "success"
        && r.history
            .as_array()
            .ok_or(BAD)?
            .iter()
            .any(|h| h["ok"] == false)
    {
        state = "partial"
    }
    if ok {
        let i = tx.instance(&t.host, &t.service, true).await?;
        tx.version(&i, expected).await?;
    }
    let entry = json!({"task":t.id,"host":t.host,"rollback":back,"ok":ok,"at":now(),"error":out["error"],"version":expected,"reconciled":out["data"]["reconciled"],"actual":out["data"]["version"]});
    transition(tx, rid, state, n, entry).await?;
    if state == "running" {
        enqueue(tx, rid, plan, &r.actor, n, undo).await?;
    }
    Ok(())
}
pub(super) async fn decide(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    let rid = num(v, "release_id")?;
    let action = key(v, "action")?;
    let r = tx.release(rid, true).await?;
    let plan = &r.plan;
    let targets = target_names(plan)?;
    let fleet = tx.fleet(&targets).await?;
    for h in &targets {
        a.group(&fleet.get(h).ok_or(MISSING)?.grp)?;
    }
    let mut index = r.cursor;
    let mut state = "running";
    match r.state.as_str() {
        "pending" => {
            a.require(if action == "exception" {
                "exception"
            } else {
                "approve"
            })?;
            ensure(a.name != r.actor, DENY)?;
            ensure(matches!(action, "approve" | "exception" | "reject"), BAD)?;
            let mut approvals = r.approvals;
            approvals[action] = json!({"by":a.name,"at":now()});
            state = approval_state(action, plan, &approvals);
            tx.approve(rid, approvals).await?;
            if state == "running" {
                let initiator = tx.actor(&r.actor).await?;
                let mut expected = plan.clone();
                expected.as_object_mut().ok_or(BAD)?.remove("recovery");
                ensure(
                    snapshot(tx, &initiator, r.artifact).await? == expected,
                    CONFLICT,
                )?;
                lock(tx, rid, plan).await?
            }
        }
        "paused" | "blocked" => {
            a.require("deploy")?;
            match action {
                "retry" => (),
                "rollback" => ensure(plan["exception"] == false, DENY)?,
                "abort" => state = "aborted",
                "skip" => {
                    index += 1;
                    if index as usize >= targets.len() {
                        state = "partial"
                    }
                }
                _ => return Err(BAD),
            }
        }
        _ => return Err(CONFLICT),
    }
    transition(
        tx,
        rid,
        state,
        index,
        json!({"action":action,"by":a.name,"at":now()}),
    )
    .await?;
    if state == "running" {
        enqueue(tx, rid, plan, &r.actor, index, action == "rollback").await?;
    }
    Ok(json!({"id":rid,"state":state}))
}
