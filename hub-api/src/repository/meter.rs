use super::*;
#[derive(FromQueryResult)]
struct Admission {
    prior: Option<i64>,
    digest: Option<String>,
    fresh: Option<i64>,
    clock: i64,
    metered: Vec<i64>,
    permitted: Option<bool>,
}
impl Tx {
    pub async fn report_list(&self, node: Option<i64>, before: i64) -> Result<V> {
        use reports::Column as C;
        let mut q = reports::Entity::find().filter(C::Id.lt(before));
        if let Some(node) = node {
            q = q.filter(C::Node.eq(node))
        }
        let rows = q.order_by_desc(C::Id).limit(200).all(&self.0).await?;
        Ok(V::Array(rows.into_iter().map(|r|json!({"id":r.id,"node":r.node,"at":r.at,"received":r.received,"billed_at":r.billed_at.unwrap_or(r.at),"unkeyed":r.event.is_none(),"clock_skew":r.at.abs_diff(r.received)>30})).collect()))
    }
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
        node: &Server,
        event: Option<&str>,
        at: Option<i64>,
        digest: &str,
        ids: Vec<i64>,
    ) -> Result<(i64, bool, Vec<i64>, i64)> {
        let row = Admission::find_by_statement(statement(
            include_str!("sql/charge.sql"),
            [
                node.id.into(),
                event.into(),
                ids.into(),
                node.group.clone().into(),
                at.into(),
                digest.into(),
            ],
        ))
        .one(&self.0)
        .await?
        .ok_or(DOWN)?;
        if let Some(id) = row.prior {
            ensure(row.digest.as_deref() == Some(digest), EVENT_CONFLICT)?;
            return Ok((id, false, vec![], row.clock));
        }
        ensure(row.permitted == Some(true), USAGE_UNBOUND)?;
        if let Some(id) = row.fresh {
            return Ok((id, true, row.metered, row.clock));
        }
        ensure(
            !at.is_some_and(|t| t > row.clock.saturating_add(30)),
            FUTURE_USAGE,
        )?;
        // A same-key writer can commit between our statement snapshot and ON CONFLICT.
        // Re-read in a new READ COMMITTED statement and compare content before acknowledging.
        let Some(event) = event else { return Err(BAD) };
        let prior = reports::Entity::find()
            .filter(reports::Column::Node.eq(node.id))
            .filter(reports::Column::Event.eq(event))
            .one(&self.0)
            .await?
            .ok_or(BAD)?;
        ensure(prior.digest == digest, EVENT_CONFLICT)?;
        Ok((prior.id, false, vec![], row.clock))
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
        cursor: (i64, i64),
    ) -> Result<V> {
        Ok(V::Array(
            projection(
                &self.0,
                include_str!("sql/traffic.sql"),
                [
                    subscription.into(),
                    node.into(),
                    from.into(),
                    until.into(),
                    cursor.0.into(),
                    cursor.1.into(),
                ],
            )
            .await?,
        ))
    }
    pub async fn quota_events(&self, before: i64, tie: i64, reset: i64) -> Result<V> {
        let rows = quota_events::Entity::find()
            .filter(Expr::cust_with_values(
                "(at,subscription,reset_report) < ($1,$2,$3)",
                [before, tie, reset],
            ))
            .order_by_desc(quota_events::Column::At)
            .order_by_desc(quota_events::Column::Subscription)
            .order_by_desc(quota_events::Column::ResetReport)
            .limit(500)
            .all(&self.0)
            .await?;
        Ok(V::Array(rows.into_iter().map(|q|json!({"subscription":q.subscription,"period_start":q.period_start,"reset_report":q.reset_report,"at":q.at,"used":q.used.to_string().parse::<i64>().unwrap_or(i64::MAX)})).collect()))
    }
}
