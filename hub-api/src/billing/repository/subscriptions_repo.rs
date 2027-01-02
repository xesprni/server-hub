use super::*;
use entity::subscriptions::{ActiveModel as Change, Column as S, Entity as Subs};
impl Tx {
    pub(in crate::billing) async fn subscription(&self, id: i64) -> Result<Subscription> {
        let r = Subs::find_by_id(id)
            .lock_exclusive()
            .one(self.connection())
            .await?
            .ok_or(MISSING)?;
        let retired:bool=self.connection().query_one(statement("SELECT EXISTS(SELECT FROM subscription_profiles WHERE subscription_id=$1 AND deleted)",[id.into()])).await?.ok_or(DOWN)?.try_get_by_index(0)?;
        ensure(!retired, MISSING)?;
        Ok(Subscription {
            name: r.name,
            enabled: r.enabled,
            expires: r.expires,
            quota: r.quota,
            period: r.period,
            nodes: r.nodes,
            groups: r.groups,
        })
    }
    pub(in crate::billing) async fn subscriptions(
        &self,
        id: Option<i64>,
        online_after: i64,
        traffic: bool,
        before: i64,
    ) -> Result<V> {
        Ok(V::Array(
            projection(
                self.connection(),
                include_str!("sql/subscriptions.sql"),
                [
                    id.into(),
                    online_after.into(),
                    traffic.into(),
                    before.into(),
                ],
            )
            .await?,
        ))
    }
    pub(in crate::billing) async fn save_subscription(
        &self,
        id: Option<i64>,
        s: Subscription,
        credentials: Option<(String, String)>,
    ) -> Result<i64> {
        let mut row = Change {
            name: Set(s.name),
            enabled: Set(s.enabled),
            expires: Set(s.expires),
            quota: Set(s.quota),
            period: Set(s.period),
            nodes: Set(s.nodes),
            groups: Set(s.groups),
            changed: Set(now()),
            ..Default::default()
        };
        if let Some(id) = id {
            row.id = Set(id);
            Subs::update(row).exec(self.connection()).await?;
            Ok(id)
        } else {
            let (digest, credential) = credentials.ok_or(BAD)?;
            row.token = Set(digest);
            row.credential = Set(credential);
            let at = self.billing_time().await?;
            row.since = Set(at);
            row.changed = Set(at);
            Ok(Subs::insert(row)
                .exec(self.connection())
                .await?
                .last_insert_id)
        }
    }
    pub(in crate::billing) async fn link(&self, id: i64, hash: String) -> Result<()> {
        self.subscription(id).await?;
        self.connection().execute(statement("UPDATE routing_links SET enabled=false,revision=revision+1 WHERE id=(SELECT routing_link_id FROM subscription_profiles WHERE subscription_id=$1)",[id.into()])).await?;
        saved(
            Subs::update_many()
                .col_expr(S::Token, Expr::value(hash))
                .filter(S::Id.eq(id))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
    pub(in crate::billing) async fn credential(&self, id: i64, uuid: String) -> Result<()> {
        self.subscription(id).await?;
        saved(
            Subs::update_many()
                .col_expr(S::Credential, Expr::value(uuid))
                .col_expr(S::Changed, Expr::value(now()))
                .filter(S::Id.eq(id))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
    pub(in crate::billing) async fn reset_usage(&self, id: i64, actor: &str) -> Result<()> {
        self.subscription(id).await?;
        let b = balances::Entity::find_by_id(id)
            .one(self.connection())
            .await?
            .ok_or(MISSING)?;
        let prior = sea_orm::prelude::Decimal::from(b.up) + sea_orm::prelude::Decimal::from(b.down);
        let at = self.billing_time().await?;
        resets::Entity::insert(resets::ActiveModel {
            actor: Set(actor.into()),
            subscription: Set(id),
            at: Set(at),
            previous: Set(prior),
            ..Default::default()
        })
        .exec_without_returning(self.connection())
        .await?;
        let watermark = usage::Entity::find()
            .filter(usage::Column::Subscription.eq(id))
            .select_only()
            .column(usage::Column::Report)
            .order_by_desc(usage::Column::Report)
            .into_tuple::<i64>()
            .one(self.connection())
            .await?
            .unwrap_or(0);
        saved(
            Subs::update_many()
                .set(Change {
                    since: Set(at),
                    changed: Set(at),
                    reset_report: Set(watermark),
                    ..Default::default()
                })
                .filter(S::Id.eq(id))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
}
impl Store {
    pub(in crate::billing) async fn download(
        &self,
        digest: String,
        group: Option<&str>,
    ) -> Result<SubConfig> {
        // One MVCC snapshot for both quota eligibility and downloadable endpoints.
        let r = self
            .connection()
            .query_one(statement(
                include_str!("sql/download.sql"),
                [digest.into(), group.into()],
            ))
            .await?
            .ok_or(MISSING)?;
        let ns: V = r.try_get("", "nodes")?;
        Ok(SubConfig {
            nodes: ns.as_array().ok_or(MISSING)?.clone(),
            credential: r.try_get("", "credential")?,
            up: r.try_get("", "up")?,
            down: r.try_get("", "down")?,
            quota: r.try_get("", "quota")?,
            expires: r.try_get("", "expires")?,
        })
    }
}
