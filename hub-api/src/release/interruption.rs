use super::*;
impl Tx {
    pub(crate) async fn expire_deployments(&self, host: Option<&str>, at: i64) -> Result<()> {
        for job in self.due_jobs(host, at).await? {
            let id = job.release.ok_or(BAD)?;
            let r = self.release(id, true).await?;
            if r.state != "running" || self.last_step(id).await?.id != job.id {
                continue;
            }
            let uncertain = job.state == "sent" || job.op == "release_check";
            let state = rollout::interrupted_state(&job.op, uncertain);
            let reason = if host.is_some() {
                "revoked"
            } else {
                "deadline"
            };
            self.task_state(
                job.id,
                if uncertain { "unknown" } else { "denied" },
                Some(json!({"ok":false,"error":reason})),
            )
            .await?;
            self.transition(
                id,
                state,
                r.cursor,
                json!({"task":job.id,"host":job.host,"action":reason,"unknown":uncertain,"at":at}),
            )
            .await?;
        }
        Ok(())
    }
}

/// Probe dispatch already owns the task lock. Check the head again under the release lock.
pub(crate) async fn dispatch_failed(
    tx: &Tx,
    task: &Task,
    rid: i64,
    unknown: bool,
    reason: &str,
) -> Result<()> {
    let r = tx.release(rid, true).await?;
    if tx.last_step(rid).await?.id == task.id {
        tx.transition(
            rid,
            rollout::interrupted_state(&task.op, unknown),
            r.cursor,
            json!({"host":task.host,"task":task.id,"unknown":unknown,"reason":reason,"at":now()}),
        )
        .await?;
    }
    Ok(())
}

pub(crate) async fn uncertain(tx: &Tx, task: &Task, rid: i64) -> Result<()> {
    let r = tx.release(rid, true).await?;
    tx.transition(
        rid,
        "unknown",
        r.cursor,
        json!({"task":task.id,"host":task.host,"unknown":true,"at":now()}),
    )
    .await
}
