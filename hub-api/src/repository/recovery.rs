use super::*;
use releases::{Column as R, Entity as Releases};
use tasks::{Column as T, Entity as Tasks};
impl Tx {
    pub async fn release_plan(&self, id: i64) -> Result<V> {
        Releases::find_by_id(id)
            .select_only()
            .column(R::Plan)
            .into_tuple()
            .one(&self.0)
            .await?
            .ok_or(MISSING)
    }
    pub async fn last_step(&self, release: i64) -> Result<Task> {
        Ok(Tasks::find()
            .filter(T::Release.eq(release))
            .order_by_desc(T::Id)
            .one(&self.0)
            .await?
            .ok_or(MISSING)?
            .into())
    }
    pub async fn owns(&self, rid: i64, host: &str, service: &str) -> Result<()> {
        ensure(
            locks::Entity::find_by_id((host.into(), service.into()))
                .filter(locks::Column::Release.eq(rid))
                .one(&self.0)
                .await?
                .is_some(),
            CONFLICT,
        )
    }
    pub async fn no_uncertain_job(&self, host: &str, service: &str) -> Result<()> {
        ensure(
            Tasks::find()
                .filter(T::Host.eq(host))
                .filter(T::Service.eq(service))
                .filter(T::Release.is_null())
                .filter(T::State.eq("unknown"))
                .filter(T::Op.is_in(["write", "file_finish", "start", "stop", "restart"]))
                .one(&self.0)
                .await?
                .is_none(),
            CONFLICT,
        )
    }
    pub async fn fence_writes(&self, targets: &[String], service: &str) -> Result<()> {
        // Serialize dispatch of a local write against lock acquisition on the same instances.
        instances::Entity::find()
            .filter(instances::Column::Host.is_in(targets))
            .filter(instances::Column::Id.eq(service))
            .order_by_asc(instances::Column::Host)
            .lock_exclusive()
            .all(&self.0)
            .await?;
        ensure(
            Tasks::find()
                .filter(T::Host.is_in(targets))
                .filter(T::Service.eq(service))
                .filter(T::Release.is_null())
                .filter(T::State.is_in(["sent", "unknown"]))
                .filter(T::Op.is_in(["write", "file_finish", "start", "stop", "restart"]))
                .one(&self.0)
                .await?
                .is_none(),
            CONFLICT,
        )
    }
    pub async fn expire_deployments(&self, host: Option<&str>, at: i64) -> Result<()> {
        // Take the task lock before the release lock, exactly like an Agent receipt.
        // Never remove a lock based on elapsed time.
        let mut q = Tasks::find()
            .filter(T::Release.is_not_null())
            .filter(T::State.is_in(["queued", "sent"]));
        if let Some(id) = host {
            q = q.filter(T::Host.eq(id))
        } else {
            q = q.filter(T::Deadline.lte(at))
        }
        let due = q
            .order_by_asc(T::Id)
            .limit(200)
            .lock_exclusive()
            .all(&self.0)
            .await?;
        for job in due {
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
    pub async fn executor(&self, id: i64, actor: &str, plan: V) -> Result<()> {
        saved(
            Releases::update_many()
                .filter(R::Id.eq(id))
                .col_expr(R::Actor, Expr::value(actor))
                .col_expr(R::Plan, Expr::value(plan))
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
}
