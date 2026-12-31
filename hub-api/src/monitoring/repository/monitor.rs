use super::*;

use incidents::Column as I;
use metric_1h::{Column as M, Entity as Hours};
use sea_orm::sea_query::extension::postgres::PgExpr;
fn latest(before: i64, tie: &str) -> sea_orm::Select<incidents::Entity> {
    let at = Expr::col(I::Data)
        .cast_json_field("at")
        .cast_as(Alias::new("bigint"));
    incidents::Entity::find()
        .filter(scope::current_epoch(
            Expr::col((incidents::Entity, I::Host)).into(),
            Expr::cust("coalesce((incidents.data->>'generation')::bigint,0)"),
            true,
        ))
        .filter(
            Condition::any().add(Expr::expr(at.clone()).lt(before)).add(
                Condition::all()
                    .add(Expr::expr(at).eq(before))
                    .add(I::Id.lt(tie)),
            ),
        )
        .order_by(
            Expr::col(I::Data)
                .cast_json_field("at")
                .cast_as(Alias::new("bigint")),
            Order::Desc,
        )
        .order_by_desc(I::Id)
}
impl Tx {
    pub(in crate::monitoring) async fn save_settings(&self, data: &V) -> Result<()> {
        use monitor_settings::{ActiveModel, Column, Entity};
        Entity::insert(ActiveModel {
            id: Set(true),
            settings: Set(data.clone()),
        })
        .on_conflict(
            OnConflict::column(Column::Id)
                .update_column(Column::Settings)
                .to_owned(),
        )
        .exec_without_returning(self.connection())
        .await?;
        Ok(())
    }
    pub(in crate::monitoring) async fn notifications(
        &self,
        a: &Actor,
        before: i64,
        tie: &str,
    ) -> Result<V> {
        let mut query = latest(before, tie);
        if !a.unrestricted() {
            query = query.filter(I::Host.in_subquery(scope::visible_ids(a)));
        }
        let list = query.limit(500).all(self.connection()).await?;
        let mut out = vec![];
        for mut event in list {
            let data = event.data.as_object_mut().ok_or(DOWN)?;
            data.insert(
                "delivered".into(),
                json!(event.delivered.filter(|v| *v > 0)),
            );
            data.insert("dead".into(), json!(event.delivered == Some(-1)));
            data.insert("attempts".into(), json!(event.mail_attempts));
            out.push(event.data)
        }
        Ok(V::Array(out))
    }
    pub(in crate::monitoring) async fn incidents(
        &self,
        host: &str,
        before: i64,
        tie: &str,
    ) -> Result<V> {
        Ok(V::Array(
            latest(before, tie)
                .filter(I::Host.eq(host))
                .limit(200)
                .all(self.connection())
                .await?
                .into_iter()
                .map(|r| r.data)
                .collect(),
        ))
    }
    pub(in crate::monitoring) async fn hourly(
        &self,
        host: &str,
        source: &str,
        from: i64,
        until: i64,
    ) -> Result<V> {
        Ok(V::Array(
            Hours::find()
                .filter(M::Host.eq(host))
                .filter(scope::current_epoch(
                    Expr::col((Hours, M::Host)).into(),
                    Expr::cust("coalesce((metric_1h.data->>'generation')::bigint,0)"),
                    false,
                ))
                .filter(M::Source.eq(source))
                .filter(M::Hour.gte(from))
                .filter(M::Hour.lt(until))
                .order_by_asc(M::Hour)
                .limit(8800)
                .all(self.connection())
                .await?
                .into_iter()
                .map(|r| json!({"host":r.host,"source":r.source,"hour":r.hour,"data":r.data}))
                .collect(),
        ))
    }
    pub(in crate::monitoring) async fn timeline(
        &self,
        host: &str,
        source: &str,
        from: i64,
        until: i64,
    ) -> Result<V> {
        Ok(V::Array(
            projection(
                self.connection(),
                include_str!("sql/timeline.sql"),
                [host.into(), from.into(), until.into(), source.into()],
            )
            .await?,
        ))
    }

    pub(in crate::monitoring) async fn archive(
        &self,
        epochs: &std::collections::BTreeMap<String, i64>,
        until: i64,
        mut values: Vec<(String, String, i64, V)>,
    ) -> Result<()> {
        let current = self
            .fleet(&epochs.keys().cloned().collect::<Vec<_>>())
            .await?;
        let hosts = epochs
            .iter()
            .filter_map(|(id, g)| {
                current
                    .get(id)
                    .filter(|h| !h.revoked && h.generation == *g)
                    .map(|_| id)
            })
            .collect::<Vec<_>>();
        if hosts.is_empty() {
            return Ok(());
        }
        values.retain(|(h, _, _, v)| hosts.contains(&h) && v["generation"] == epochs[h]);
        for chunk in values.chunks(1000) {
            let rows = chunk
                .iter()
                .map(|(host, source, hour, data)| metric_1h::ActiveModel {
                    host: Set(host.clone()),
                    source: Set(source.clone()),
                    hour: Set(*hour),
                    data: Set(data.clone()),
                });
            Hours::insert_many(rows)
                .on_conflict(
                    OnConflict::columns([M::Host, M::Source, M::Hour])
                        .update_column(M::Data)
                        .to_owned(),
                )
                .exec_without_returning(self.connection())
                .await?;
        }
        self.advance_archive(hosts, until).await
    }
}
impl Store {
    pub(in crate::monitoring) async fn claim_mail(&self, at: i64) -> Result<Vec<Mail>> {
        let rows = self
            .connection()
            .query_all(statement(include_str!("sql/claim_mail.sql"), [at.into()]))
            .await?;
        rows.into_iter()
            .map(|r| {
                Ok(Mail {
                    id: r.try_get("", "id")?,
                    event: r.try_get("", "data")?,
                    attempt: r.try_get("", "mail_attempts")?,
                })
            })
            .collect()
    }
    pub(in crate::monitoring) async fn mail_results(&self, items: Vec<V>) -> Result<()> {
        if !items.is_empty() {
            self.connection()
                .execute(statement(
                    include_str!("sql/mail_results.sql"),
                    [json!(items).into()],
                ))
                .await?;
        }
        Ok(())
    }
}

impl Tx {
    pub(in crate::monitoring) async fn settings(&self) -> Result<Option<V>> {
        Ok(monitor_settings::Entity::find_by_id(true)
            .lock_exclusive()
            .one(self.connection())
            .await?
            .map(|s| s.settings))
    }
}
impl IncidentSink for Tx {
    async fn ingest(&self, events: Vec<V>) -> Result<()> {
        for chunk in events.chunks(1000) {
            let mut rows = Vec::with_capacity(chunk.len());
            for e in chunk {
                rows.push(incidents::ActiveModel {
                    id: Set(key(e, "id")?.into()),
                    host: Set(key(e, "host")?.into()),
                    data: Set(e.clone()),
                    ..Default::default()
                });
            }
            incidents::Entity::insert_many(rows)
                .on_conflict(OnConflict::column(I::Id).do_nothing().to_owned())
                .exec_without_returning(self.connection())
                .await?;
        }
        Ok(())
    }
}

impl ArchiveRetention for Store {
    async fn prune_hours(&self, archive_cutoff: i64) -> Result<()> {
        metric_1h::Entity::delete_many()
            .filter(metric_1h::Column::Hour.lt(archive_cutoff))
            .exec(self.connection())
            .await?;
        Ok(())
    }
}
