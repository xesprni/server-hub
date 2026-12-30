use super::*;
use sea_orm::sea_query::extension::postgres::PgExpr;
use upgrades::{Column as U, Entity as Batches};
impl From<upgrades::Model> for Batch {
    fn from(r: upgrades::Model) -> Self {
        Self {
            id: r.id,
            actor: r.actor,
            hosts: r.hosts,
            version: r.version,
            digest: r.digest,
            step: r.step,
        }
    }
}
impl Tx {
    pub async fn batches(&self, a: &Actor, before: i64) -> Result<V> {
        // Exclude any batch containing an inaccessible target, before pagination.
        let mut query = Batches::find();
        if !a.unrestricted() {
            let any = sea_orm::sea_query::extension::postgres::PgFunc::any(Expr::col((
                Batches,
                U::Hosts,
            )));
            let member = Expr::col((hosts::Entity, hosts::Column::Id)).eq(any);
            query = query
                .filter(U::Actor.eq(&a.name))
                .filter(permitted_targets(a, member))
        }
        Ok(V::Array(query.filter(U::Id.lt(before)).order_by_desc(U::Id).limit(100).all(&self.0).await?.into_iter().map(|r|json!({"id":r.id,"actor":r.actor,"version":r.version,"digest":r.digest,"hosts":r.hosts,"step":r.step,"task":r.task,"state":r.state,"results":r.results})).collect()))
    }
    pub async fn overlapping_batch(&self, targets: &[String]) -> Result<bool> {
        Ok(Batches::find()
            .filter(U::State.is_in(["running", "stalled"]))
            .filter(Expr::col(U::Hosts).binary(
                sea_orm::sea_query::extension::postgres::PgBinOper::Overlap,
                Expr::value(targets.to_vec()),
            ))
            .one(&self.0)
            .await?
            .is_some())
    }
    pub async fn new_batch(
        &self,
        actor: String,
        hosts: Vec<String>,
        version: String,
        digest: String,
    ) -> Result<Batch> {
        let entry = upgrades::ActiveModel {
            actor: Set(actor),
            hosts: Set(hosts),
            version: Set(version),
            digest: Set(digest),
            ..Default::default()
        };
        Ok(Batches::insert(entry)
            .exec_with_returning(&self.0)
            .await?
            .into())
    }
    pub async fn schedule_batch(&self, id: i64, task: i64) -> Result<()> {
        saved(
            Batches::update_many()
                .col_expr(U::Task, Expr::value(task))
                .filter(U::Id.eq(id))
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
    pub async fn upgrade_state(&self, task: i64, state: &str) -> Result<()> {
        Batches::update_many()
            .col_expr(U::State, Expr::value(state))
            .filter(U::Task.eq(task))
            .exec(&self.0)
            .await?;
        Ok(())
    }
    pub async fn batch_for_task(&self, host: &str, task: i64) -> Result<Option<Batch>> {
        let valid = tasks::Entity::find()
            .select_only()
            .column(tasks::Column::Id)
            .filter(tasks::Column::Host.eq(host))
            .filter(tasks::Column::State.eq("success"))
            .into_query();
        Ok(Batches::find()
            .filter(U::State.is_in(["running", "stalled"]))
            .filter(U::Task.eq(task))
            .filter(U::Task.in_subquery(valid))
            .lock_exclusive()
            .one(&self.0)
            .await?
            .map(Into::into))
    }
    pub async fn record_upgrade(&self, id: i64, state: &str, result: V) -> Result<()> {
        saved(
            Batches::update_many()
                .filter(U::Id.eq(id))
                .col_expr(U::Step, Expr::col(U::Step).add(1))
                .col_expr(U::State, Expr::value(state))
                .col_expr(
                    U::Results,
                    Expr::col(U::Results).concatenate(json!([result])),
                )
                .exec(&self.0)
                .await?
                .rows_affected,
        )
    }
}
