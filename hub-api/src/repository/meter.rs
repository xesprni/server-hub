use super::*;
use reports::{Column as R, Entity as Reports};
use subscriptions::Column as S;
impl Tx {
    pub async fn billing_time(&self) -> Result<i64> {
        let row = self
            .0
            .query_one(statement(
                "SELECT floor(extract(epoch FROM clock_timestamp()))::bigint",
                [],
            ))
            .await?
            .ok_or(DOWN)?;
        Ok(row.try_get_by_index(0)?)
    }
    pub async fn remember_report(
        &self,
        node: i64,
        event: Option<&str>,
        at: i64,
        received: i64,
        digest: String,
    ) -> Result<(i64, bool)> {
        let value = reports::ActiveModel {
            node: Set(node),
            event: Set(event.map(str::to_owned)),
            at: Set(at),
            received: Set(received),
            billed_at: Set(Some(if received.abs_diff(at) <= 30 {
                received
            } else {
                at
            })),
            digest: Set(digest.clone()),
            ..Default::default()
        };
        let keys = Reports::insert(value)
            .on_conflict(
                OnConflict::columns([R::Node, R::Event])
                    .do_nothing()
                    .to_owned(),
            )
            .exec_with_returning_keys(&self.0)
            .await?;
        if let Some(id) = keys.first() {
            return Ok((*id, true));
        }
        let r = Reports::find()
            .filter(R::Node.eq(node))
            .filter(R::Event.eq(event.ok_or(BAD)?))
            .one(&self.0)
            .await?
            .ok_or(CONFLICT)?;
        ensure(r.digest == digest, CONFLICT)?;
        Ok((r.id, false))
    }
    pub async fn billing_grants(
        &self,
        ids: &[i64],
    ) -> Result<Vec<(i64, Vec<i64>, Vec<String>, i64)>> {
        // Keep the same row lock order for concurrent multi-subscription reports.
        Ok(subscriptions::Entity::find()
            .select_only()
            .columns([S::Id, S::Nodes, S::Groups, S::Quota])
            .filter(S::Id.is_in(ids.iter().copied()))
            .order_by_asc(S::Id)
            .lock_exclusive()
            .into_tuple()
            .all(&self.0)
            .await?)
    }
    pub async fn charge(
        &self,
        report: i64,
        entries: Vec<Usage>,
        metered: Vec<i64>,
        received: i64,
    ) -> Result<()> {
        if entries.is_empty() {
            return Ok(());
        }
        usage::Entity::insert_many(entries.into_iter().map(|e| usage::ActiveModel {
            report: Set(report),
            subscription: Set(e.subscription),
            up: Set(e.up),
            down: Set(e.down),
        }))
        .exec_without_returning(&self.0)
        .await?;
        if !metered.is_empty() {
            self.0
                .execute(statement(
                    include_str!("sql/quota.sql"),
                    [metered.into(), received.into()],
                ))
                .await?;
        }
        Ok(())
    }
    pub async fn traffic(
        &self,
        subscription: Option<i64>,
        node: Option<i64>,
        from: i64,
        until: i64,
    ) -> Result<V> {
        Ok(V::Array(
            projection(
                &self.0,
                include_str!("sql/traffic.sql"),
                [subscription.into(), node.into(), from.into(), until.into()],
            )
            .await?,
        ))
    }
    pub async fn quota_events(&self) -> Result<V> {
        let rows = quota_events::Entity::find()
            .order_by_desc(quota_events::Column::At)
            .limit(500)
            .all(&self.0)
            .await?;
        Ok(V::Array(rows.into_iter().map(|q|json!({"subscription":q.subscription,"period_start":q.period_start,"reset_report":q.reset_report,"at":q.at,"used":q.used.to_string().parse::<i64>().ok()})).collect()))
    }
}
