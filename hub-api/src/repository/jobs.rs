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
    pub async fn task(&self, id: i64) -> Result<Task> {
        Ok(Jobs::find_by_id(id)
            .one(&self.0)
            .await?
            .ok_or(MISSING)?
            .into())
    }
    pub async fn lock_task(&self, host: &str, id: i64) -> Result<Task> {
        Ok(Jobs::find_by_id(id)
            .filter(T::Host.eq(host))
            .lock_exclusive()
            .one(&self.0)
            .await?
            .ok_or(MISSING)?
            .into())
    }
    pub async fn pending(&self, key: &str) -> Result<u64> {
        Ok(Jobs::find()
            .filter(T::Host.eq(key))
            .filter(T::State.is_in(["queued", "sent"]))
            .filter(T::Deadline.gt(now()))
            .count(&self.0)
            .await?)
    }
    pub async fn enqueue(&self, j: Job<'_>) -> Result<i64> {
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
        Ok(Jobs::insert(row).exec(&self.0).await?.last_insert_id)
    }
    pub async fn evidence(&self, id: i64, value: V) -> Result<()> {
        saved(
            Jobs::update_many()
                .filter(T::Id.eq(id))
                .col_expr(T::Evidence, Expr::value(value))
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn verifying(&self, id: i64, original: i64) -> Result<()> {
        saved(
            Jobs::update_many()
                .filter(T::Id.eq(id))
                .col_expr(T::Verifies, Expr::value(original))
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn next_task(&self, host: &str) -> Result<Option<Task>> {
        Ok(Jobs::find()
            .filter(T::Host.eq(host))
            .filter(T::State.is_in(["queued", "sent"]))
            .order_by_asc(T::Id)
            .lock_exclusive()
            .one(&self.0)
            .await?
            .map(Into::into))
    }
    pub async fn task_state(&self, id: i64, state: &str, result: Option<V>) -> Result<()> {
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
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn locked(&self, host: &str, service: &str) -> Result<bool> {
        Ok(locks::Entity::find_by_id((host.into(), service.into()))
            .one(&self.0)
            .await?
            .is_some())
    }
}
