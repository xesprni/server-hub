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
    tx.fence_writes(&target_names(plan)?, key(&plan["settings"], "service")?)
        .await?;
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
pub(super) async fn transition(tx: &Tx, rid: i64, state: &str, index: i32, entry: V) -> Result<()> {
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
    let strategy = if plan["exception"] == true {
        "manual"
    } else {
        key(&plan["settings"], "strategy")?
    };
    let history = r.history.as_array().ok_or(BAD)?;
    let count = plan["targets"].as_array().ok_or(BAD)?.len() as i32;
    let unchanged = out["unchanged"] == true && !back && !ok;
    let reverse = history
        .iter()
        .rev()
        .find(|e| {
            e["action"] == "rollback"
                || e["action"] == "skip"
                || e["action"] == "retry" && e["rollback"] != true
        })
        .is_some_and(|e| e["action"] == "rollback");
    let (mut state, n, undo) =
        if back && ok && (reverse || strategy == "all") || unchanged && strategy == "all" {
            match changed_target(plan, history, index - 1)? {
                Some(i) => ("running", i, true),
                None => ("reverted", 0, false),
            }
        } else if unchanged {
            if strategy == "continue" {
                if index + 1 < count {
                    ("running", index + 1, false)
                } else {
                    ("partial", index, false)
                }
            } else {
                ("paused", index, false)
            }
        } else {
            next(strategy, ok, back, index, count)
        };
    if state == "success" && !all_prior_succeeded(plan, history, index)? {
        state = "partial"
    }
    if ok {
        let i = tx.instance(&t.host, &t.service, true).await?;
        tx.version(&i, expected).await?;
    }
    let entry = json!({"task":t.id,"host":t.host,"rollback":back,"ok":ok,"unchanged":unchanged,"changed":!unchanged&&(!back||!ok),"at":now(),"error":out["error"],"version":expected,"reconciled":out["data"]["reconciled"],"actual":out["data"]["version"]});
    transition(tx, rid, state, n, entry).await?;
    if state == "running" {
        enqueue(tx, rid, plan, &r.actor, n, undo).await?;
    }
    Ok(())
}
pub(super) async fn decide(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    let rid = num(v, "release_id")?;
    let action = key(v, "action")?;
    // Lock the fleet in host order before taking the release row, like revoke and receipts.
    let observed = tx.release_plan(rid).await?;
    let targets = target_names(&observed)?;
    let fleet = tx.fleet(&targets).await?;
    let r = tx.release(rid, true).await?;
    let plan = &r.plan;
    ensure(plan == &observed, CONFLICT)?;
    for h in &targets {
        a.group(&fleet.get(h).ok_or(MISSING)?.grp)?;
    }
    let mut index = r.cursor;
    let mut state = "running";
    let mut back = false;
    let mut executor = r.actor.clone();
    match r.state.as_str() {
        "unknown" => return recovery::resolve(tx, &r, a, v).await,
        "approved" => {
            a.require("deploy")?;
            ensure(
                action == "start" && r.approvals["approve"]["by"] != a.name,
                DENY,
            )?;
            ensure(snapshot(tx, a, r.artifact).await? == *plan, CONFLICT)?;
            lock(tx, rid, plan).await?;
            executor = a.name.clone();
            tx.executor(rid, &a.name, plan.clone()).await?;
        }
        "pending" => {
            if action == "reject" && plan["exception"] == true {
                ensure(a.can("approve") || a.can("exception"), DENY)?
            } else {
                a.require(if action == "exception" {
                    "exception"
                } else {
                    "approve"
                })?;
            }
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
                    planning::prepare(tx, &initiator, r.artifact, true).await? == expected,
                    CONFLICT,
                )?;
                if initiator.can("deploy") {
                    lock(tx, rid, plan).await?
                } else {
                    state = "approved";
                }
            }
        }
        "paused" | "blocked" => {
            a.require("deploy")?;
            match action {
                "retry" => {
                    back = r.state == "blocked";
                    if !back {
                        ensure(
                            !changed(r.history.as_array().ok_or(DOWN)?, &targets[index as usize]),
                            conflict("rollback or inspect the changed target first"),
                        )?;
                        let i = tx
                            .instance(
                                &targets[index as usize],
                                key(&plan["settings"], "service")?,
                                false,
                            )
                            .await?;
                        ensure(
                            i.info["version"] == plan["targets"][index as usize]["previous"],
                            conflict("verify or restore the original version before retry"),
                        )?;
                    }
                }
                "rollback" => {
                    ensure(plan["exception"] == false, DENY)?;
                    if let Some(i) = changed_target(plan, r.history.as_array().ok_or(BAD)?, index)?
                    {
                        index = i;
                        back = true
                    } else {
                        state = "reverted";
                    }
                }
                "abort" => state = "aborted",
                "skip" => {
                    ensure(r.state != "blocked", CONFLICT)?;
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
        json!({"action":action,"by":a.name,"at":now(),"rollback":back,"submitter":r.actor}),
    )
    .await?;
    if state == "running" {
        enqueue(tx, rid, plan, &executor, index, back).await?;
    }
    Ok(json!({"id":rid,"state":state}))
}
