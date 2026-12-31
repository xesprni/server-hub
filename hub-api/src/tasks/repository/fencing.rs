use super::*;
use tasks::{Column as T, Entity as Tasks};
impl Tx {}
impl WriteFence for Tx {
    async fn no_uncertain_job(&self, host: &str, service: &str) -> Result<()> {
        ensure(
            Tasks::find()
                .filter(T::Host.eq(host))
                .filter(T::Service.eq(service))
                .filter(T::Release.is_null())
                .filter(T::State.eq("unknown"))
                .filter(T::Op.is_in(["write", "file_finish", "start", "stop", "restart"]))
                .one(self.connection())
                .await?
                .is_none(),
            CONFLICT,
        )
    }
    async fn fence_writes(&self, targets: &[String], service: &str) -> Result<()> {
        self.fence_instances(targets, service).await?;
        ensure(
            Tasks::find()
                .filter(T::Host.is_in(targets))
                .filter(T::Service.eq(service))
                .filter(T::Release.is_null())
                .filter(T::State.is_in(["sent", "unknown"]))
                .filter(T::Op.is_in(["write", "file_finish", "start", "stop", "restart"]))
                .one(self.connection())
                .await?
                .is_none(),
            CONFLICT,
        )
    }
    async fn last_step(&self, release: i64) -> Result<Task> {
        Ok(Tasks::find()
            .filter(T::Release.eq(release))
            .order_by_desc(T::Id)
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .into())
    }
    async fn due_jobs(&self, host: Option<&str>, at: i64) -> Result<Vec<Task>> {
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
            .all(self.connection())
            .await?;
        Ok(due.into_iter().map(Task::from).collect())
    }
}
