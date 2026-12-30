use super::*;
use tasks::{Column as T, Entity as Jobs};
impl Store {
    pub async fn maintain(
        &self,
        at: i64,
        result_cutoff: i64,
        archive_cutoff: i64,
        upgrade_cutoff: i64,
    ) -> Result<()> {
        self.prune_events(at).await?;
        command_keys::Entity::delete_many()
            .filter(command_keys::Column::Expires.lte(at))
            .exec(&self.0)
            .await?;
        sessions::Entity::delete_many()
            .filter(sessions::Column::Expires.lt(at))
            .exec(&self.0)
            .await?;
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
                .exec(&self.0)
                .await?;
        }
        upgrades::Entity::update_many()
            .filter(upgrades::Column::State.eq("running"))
            .filter(
                upgrades::Column::Task.in_subquery(
                    Jobs::find()
                        .select_only()
                        .column(T::Id)
                        .filter(T::Deadline.lt(upgrade_cutoff))
                        .into_query(),
                ),
            )
            .col_expr(upgrades::Column::State, Expr::value("stalled"))
            .exec(&self.0)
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
            .exec(&self.0)
            .await?;
        metric_1h::Entity::delete_many()
            .filter(metric_1h::Column::Hour.lt(archive_cutoff))
            .exec(&self.0)
            .await?;
        file_transfers::Entity::delete_many()
            .filter(file_transfers::Column::Expires.lt(at - 86400))
            .exec(&self.0)
            .await?;
        Ok(())
    }
}
