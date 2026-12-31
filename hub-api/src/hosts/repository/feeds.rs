use super::*;
use hosts::Column as H;
use std::collections::HashMap;
impl Tx {}
impl Store {}
impl FeedCursor for Tx {
    async fn current_feeds(&self, hosts: &[&Host]) -> Result<HashMap<String, i64>> {
        Ok(hosts::Entity::find()
            .select_only()
            .columns([H::Id, H::Generation])
            .filter(H::Id.is_in(hosts.iter().map(|h| &h.id)))
            .filter(H::Revoked.eq(false))
            .order_by_asc(H::Id)
            .lock_exclusive()
            .into_tuple::<(String, i64)>()
            .all(self.connection())
            .await?
            .into_iter()
            .collect())
    }
    async fn advance_feed(&self, hosts: &[&Host], cursor: i64) -> Result<()> {
        let mut criteria = Condition::any();
        for h in hosts {
            criteria = criteria.add(
                Condition::all()
                    .add(H::Id.eq(&h.id))
                    .add(H::Generation.eq(h.generation)),
            )
        }
        let count = hosts::Entity::update_many()
            .filter(criteria)
            .filter(H::Revoked.eq(false))
            .col_expr(
                H::IncidentCursor,
                Expr::case(H::IncidentCursor.lt(cursor), cursor)
                    .finally(Expr::col(H::IncidentCursor))
                    .into(),
            )
            .exec(self.connection())
            .await?
            .rows_affected;
        ensure(count == hosts.len() as u64, CONFLICT)
    }
    async fn advance_archive(&self, hosts: Vec<&String>, until: i64) -> Result<()> {
        use archive_cursors::{ActiveModel, Column, Entity};
        Entity::insert_many(hosts.into_iter().map(|id| ActiveModel {
            host: Set(id.clone()),
            until_hour: Set(until),
        }))
        .on_conflict(
            OnConflict::column(Column::Host)
                .update_column(Column::UntilHour)
                .action_and_where(Expr::col((Entity, Column::UntilHour)).lte(until))
                .to_owned(),
        )
        .exec_without_returning(self.connection())
        .await?;
        Ok(())
    }
    async fn transport_state(&self, host: &str, unreachable: bool) -> Result<()> {
        saved(
            hosts::Entity::update_many()
                .filter(H::Id.eq(host))
                .col_expr(H::MonitorUnreachable, Expr::value(unreachable))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
}

impl FeedConfig for Store {
    async fn monitor_hosts(&self, after: &str) -> Result<Vec<MonitorHost>> {
        let list = hosts::Entity::find()
            .filter(H::Id.gt(after))
            .limit(120)
            .filter(
                Condition::any()
                    .add(H::Secret.is_not_null())
                    .add(H::Revoked.eq(true)),
            )
            .order_by_asc(H::Id)
            .all(self.connection())
            .await?;
        let mut cursors = archive_cursors::Entity::find()
            .filter(archive_cursors::Column::Host.is_in(list.iter().map(|h| &h.id)))
            .all(self.connection())
            .await?
            .into_iter()
            .map(|c| (c.host, c.until_hour))
            .collect::<HashMap<_, _>>();
        Ok(list
            .into_iter()
            .map(|mut h| MonitorHost {
                cursor: cursors.remove(&h.id),
                digest: h.monitor.take(),
                host: h.into(),
            })
            .collect())
    }
    async fn synced(&self, pairs: &[(String, i64)]) -> Result<()> {
        if pairs.is_empty() {
            return Ok(());
        }
        let mut condition = Condition::any();
        for (id, rev) in pairs {
            condition = condition.add(
                Condition::all()
                    .add(H::Id.eq(id))
                    .add(H::MonitorRev.eq(*rev)),
            )
        }
        hosts::Entity::update_many()
            .filter(condition)
            .col_expr(H::Synced, Expr::col(H::MonitorRev).into())
            .exec(self.connection())
            .await?;
        Ok(())
    }
}
