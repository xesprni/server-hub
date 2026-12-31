use super::*;
use hosts::Column as H;
use incidents::Column as I;
use metric_1h::{Column as M, Entity as Hours};
use sea_orm::sea_query::extension::postgres::PgExpr;
use std::collections::HashMap;
fn latest(before: i64, tie: &str) -> sea_orm::Select<incidents::Entity> {
    let at = Expr::col(I::Data)
        .cast_json_field("at")
        .cast_as(Alias::new("bigint"));
    incidents::Entity::find()
 .filter(Expr::cust("EXISTS(SELECT 1 FROM hosts h WHERE h.id=incidents.host AND NOT h.revoked AND h.generation=coalesce((incidents.data->>'generation')::bigint,0))"))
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
    pub async fn transport_state(&self, host: &str, unreachable: bool) -> Result<()> {
        saved(
            hosts::Entity::update_many()
                .filter(H::Id.eq(host))
                .col_expr(H::MonitorUnreachable, Expr::value(unreachable))
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn save_settings(&self, data: &V) -> Result<()> {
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
        .exec_without_returning(&self.0)
        .await?;
        Ok(())
    }
    pub async fn notifications(&self, a: &Actor, before: i64, tie: &str) -> Result<V> {
        let mut query = latest(before, tie);
        if !a.unrestricted() {
            query = query.filter(
                I::Host.in_subquery(
                    hosts::Entity::find()
                        .select_only()
                        .column(H::Id)
                        .filter(H::Grp.is_in(&a.groups))
                        .into_query(),
                ),
            );
        }
        let list = query.limit(500).all(&self.0).await?;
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
    pub async fn incidents(&self, host: &str, before: i64, tie: &str) -> Result<V> {
        Ok(V::Array(
            latest(before, tie)
                .filter(I::Host.eq(host))
                .limit(200)
                .all(&self.0)
                .await?
                .into_iter()
                .map(|r| r.data)
                .collect(),
        ))
    }
    pub async fn hourly(&self, host: &str, source: &str, from: i64, until: i64) -> Result<V> {
        Ok(V::Array(
            Hours::find()
                .filter(M::Host.eq(host)).filter(Expr::cust("EXISTS(SELECT 1 FROM hosts h WHERE h.id=metric_1h.host AND h.generation=coalesce((metric_1h.data->>'generation')::bigint,0))"))
                .filter(M::Source.eq(source))
                .filter(M::Hour.gte(from))
                .filter(M::Hour.lt(until))
                .order_by_asc(M::Hour)
                .limit(8800)
                .all(&self.0)
                .await?
                .into_iter()
                .map(|r| json!({"host":r.host,"source":r.source,"hour":r.hour,"data":r.data}))
                .collect(),
        ))
    }
    pub async fn trends(&self, host: &str, generation: i64, from: i64, until: i64) -> Result<V> {
        let rows = Hours::find()
            .filter(M::Host.eq(host))
            .filter(M::Hour.gte(from))
            .filter(M::Hour.lt(until))
            .filter(
                Condition::any()
                    .add(M::Source.eq("host"))
                    .add(M::Source.not_like("resource-%")),
            )
            .order_by_asc(M::Hour)
            .all(&self.0)
            .await?;
        Ok(V::Array(rows.into_iter().filter(|r|r.data["generation"].as_i64().unwrap_or(0)==generation)
            .map(|r|json!({"at":r.hour,"source":r.source,"value":r.data["avg"],"detail":r.data["detail"]})).collect()))
    }
    pub async fn timeline(&self, host: &str, source: &str, from: i64, until: i64) -> Result<V> {
        Ok(V::Array(
            projection(
                &self.0,
                include_str!("sql/timeline.sql"),
                [host.into(), from.into(), until.into(), source.into()],
            )
            .await?,
        ))
    }
    pub async fn current_feeds(&self, hosts: &[&Host]) -> Result<HashMap<String, i64>> {
        Ok(hosts::Entity::find()
            .select_only()
            .columns([H::Id, H::Generation])
            .filter(H::Id.is_in(hosts.iter().map(|h| &h.id)))
            .filter(H::Revoked.eq(false))
            .order_by_asc(H::Id)
            .lock_exclusive()
            .into_tuple::<(String, i64)>()
            .all(&self.0)
            .await?
            .into_iter()
            .collect())
    }
    pub async fn advance_feed(&self, hosts: &[&Host], cursor: i64) -> Result<()> {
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
            .exec(&self.0)
            .await?
            .rows_affected;
        ensure(count == hosts.len() as u64, CONFLICT)
    }
    pub async fn ingest(&self, events: Vec<V>) -> Result<()> {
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
                .exec_without_returning(&self.0)
                .await?;
        }
        Ok(())
    }
    pub async fn archive(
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
                .exec_without_returning(&self.0)
                .await?;
        }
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
        .exec_without_returning(&self.0)
        .await?;
        Ok(())
    }
}
impl Store {
    pub async fn monitor_hosts(&self, after: &str) -> Result<Vec<MonitorHost>> {
        let list = hosts::Entity::find()
            .filter(H::Id.gt(after))
            .limit(120)
            .filter(
                Condition::any()
                    .add(H::Secret.is_not_null())
                    .add(H::Revoked.eq(true)),
            )
            .order_by_asc(H::Id)
            .all(&self.0)
            .await?;
        let mut cursors = archive_cursors::Entity::find()
            .filter(archive_cursors::Column::Host.is_in(list.iter().map(|h| &h.id)))
            .all(&self.0)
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
    pub async fn synced(&self, pairs: &[(String, i64)]) -> Result<()> {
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
            .exec(&self.0)
            .await?;
        Ok(())
    }
    pub async fn claim_mail(&self, at: i64) -> Result<Vec<Mail>> {
        let rows = self
            .0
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
    pub async fn mail_results(&self, items: Vec<V>) -> Result<()> {
        if !items.is_empty() {
            self.0
                .execute(statement(
                    include_str!("sql/mail_results.sql"),
                    [json!(items).into()],
                ))
                .await?;
        }
        Ok(())
    }
}
