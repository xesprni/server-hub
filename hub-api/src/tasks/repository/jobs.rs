use super::*;
use sea_orm::PaginatorTrait;
use tasks::{Column as T, Entity as Jobs};
impl From<tasks::Model> for Task {
    fn from(t: tasks::Model) -> Self {
        Self {
            id: t.id,
            host: t.host,
            actor: t.actor,
            op: t.op,
            service: t.service,
            args: t.args,
            deadline: t.deadline,
            rev: t.rev,
            instance_rev: t.instance_rev,
            release: t.release,
            state: t.state,
            result: t.result,
            evidence: t.evidence,
            verifies: t.verifies,
        }
    }
}
impl Tx {
    pub(in crate::tasks) async fn task(&self, id: i64) -> Result<Task> {
        Ok(Jobs::find_by_id(id)
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .into())
    }

    pub(in crate::tasks) async fn pending(&self, key: &str) -> Result<u64> {
        Ok(Jobs::find()
            .filter(T::Host.eq(key))
            .filter(T::State.is_in(["queued", "sent"]))
            .filter(T::Deadline.gt(now()))
            .count(self.connection())
            .await?)
    }

    pub(in crate::tasks) async fn evidence(&self, id: i64, value: V) -> Result<()> {
        saved(
            Jobs::update_many()
                .filter(T::Id.eq(id))
                .col_expr(T::Evidence, Expr::value(value))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
    pub(in crate::tasks) async fn verifying(&self, id: i64, original: i64) -> Result<()> {
        saved(
            Jobs::update_many()
                .filter(T::Id.eq(id))
                .col_expr(T::Verifies, Expr::value(original))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
}

impl Store {}
impl Queue for Tx {
    async fn enqueue(&self, j: Job<'_>) -> Result<i64> {
        let row = tasks::ActiveModel {
            host: Set(j.host.into()),
            actor: Set(j.actor.into()),
            op: Set(j.op.into()),
            service: Set(j.service.into()),
            args: Set(j.args),
            deadline: Set(j.deadline),
            rev: Set(j.rev),
            instance_rev: Set(j.instance_rev),
            release: Set(j.release),
            ..Default::default()
        };
        Ok(Jobs::insert(row)
            .exec(self.connection())
            .await?
            .last_insert_id)
    }
    async fn lock_task(&self, host: &str, id: i64) -> Result<Task> {
        Ok(Jobs::find_by_id(id)
            .filter(T::Host.eq(host))
            .lock_exclusive()
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .into())
    }
    async fn next_task(&self, host: &str) -> Result<Option<Task>> {
        Ok(Jobs::find()
            .filter(T::Host.eq(host))
            .filter(T::State.is_in(["queued", "sent"]))
            .order_by_asc(T::Id)
            .lock_exclusive()
            .one(self.connection())
            .await?
            .map(Into::into))
    }
    async fn task_state(&self, id: i64, state: &str, result: Option<V>) -> Result<()> {
        let mut change = tasks::ActiveModel {
            state: Set(state.into()),
            ..Default::default()
        };
        if let Some(response) = result {
            change.args = Set(json!({}));
            change.result = Set(Some(response));
        }
        saved(
            Jobs::update_many()
                .set(change)
                .filter(T::Id.eq(id))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
}

impl JobRetention for Store {
    async fn expire_jobs(&self, at: i64, result_cutoff: i64, upgrade_cutoff: i64) -> Result<()> {
        for (from, to) in [("queued", "expired"), ("sent", "unknown")] {
            Jobs::update_many()
                .set(tasks::ActiveModel {
                    args: Set(json!({})),
                    state: Set(to.into()),
                    ..Default::default()
                })
                .filter(T::Release.is_null())
                .filter(T::State.eq(from))
                .filter(T::Deadline.lte(at))
                .exec(self.connection())
                .await?;
        }
        entity::upgrades::Entity::update_many()
            .filter(entity::upgrades::Column::State.eq("running"))
            .filter(
                entity::upgrades::Column::Task.in_subquery(
                    Jobs::find()
                        .select_only()
                        .column(T::Id)
                        .filter(T::Deadline.lt(upgrade_cutoff))
                        .into_query(),
                ),
            )
            .col_expr(entity::upgrades::Column::State, Expr::value("stalled"))
            .exec(self.connection())
            .await?;
        let ordinary = Condition::all()
            .add(T::Created.lt(result_cutoff))
            .add(T::State.is_not_in(["queued", "sent"]))
            .add(T::Release.is_null());
        let transfer = Condition::all()
            .add(T::Op.starts_with("file_"))
            .add(T::Deadline.lte(at));
        Jobs::update_many()
            .filter(Condition::any().add(ordinary).add(transfer))
            .filter(
                Condition::any()
                    .add(T::Result.is_not_null())
                    .add(T::Args.ne(json!({}))),
            )
            .set(tasks::ActiveModel {
                args: Set(json!({})),
                result: Set(None),
                ..Default::default()
            })
            .exec(self.connection())
            .await?;
        Ok(())
    }
}
