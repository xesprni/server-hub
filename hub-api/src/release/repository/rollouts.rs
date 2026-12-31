use super::*;
use artifacts::{Column as A, Entity as Assets};
use policies::{Column as P, Entity as Policies};
use releases::{Column as R, Entity as Releases};
use sea_orm::sea_query::extension::postgres::PgExpr;
fn json_membership(targets: SimpleExpr) -> SimpleExpr {
    targets.binary(
        sea_orm::sea_query::BinOper::Custom("?"),
        scope::host_column(),
    )
}
impl From<releases::Model> for Release {
    fn from(r: releases::Model) -> Self {
        Self {
            id: r.id,
            actor: r.actor,
            artifact: r.artifact,
            plan: r.plan,
            state: r.state,
            cursor: r.cursor,
            history: r.history,
            approvals: r.approvals,
        }
    }
}
impl Tx {
    pub(in crate::release) async fn policy(
        &self,
        scope: &str,
        exclusive: bool,
    ) -> Result<Option<Policy>> {
        let q = Policies::find_by_id(scope);
        let row = if exclusive {
            q.lock_exclusive()
        } else {
            q.lock_shared()
        }
        .one(self.connection())
        .await?;
        Ok(row.map(|r| Policy {
            settings: r.settings,
            rev: r.rev,
        }))
    }
    pub(in crate::release) async fn save_policy(&self, scope: String, settings: V) -> Result<()> {
        let values = policies::ActiveModel {
            scope: Set(scope),
            settings: Set(settings),
            rev: Set(1),
        };
        Policies::insert(values)
            .on_conflict(
                OnConflict::column(P::Scope)
                    .update_column(P::Settings)
                    .value(P::Rev, Expr::col((Policies, P::Rev)).add(1))
                    .to_owned(),
            )
            .exec_without_returning(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::release) async fn policies(&self, a: &Actor, after: &str) -> Result<V> {
        let mut query = Policies::find();
        if !a.unrestricted() {
            let ids = Expr::col((Policies, P::Settings)).get_json_field("hosts");
            query = query.filter(scope::permitted_targets(a, json_membership(ids)));
        }
        Ok(V::Array(
            query
                .filter(P::Scope.gt(after))
                .order_by_asc(P::Scope)
                .limit(200)
                .all(self.connection())
                .await?
                .into_iter()
                .map(|r| json!({"scope":r.scope,"settings":r.settings,"rev":r.rev}))
                .collect(),
        ))
    }
    pub(in crate::release) async fn register_asset(
        &self,
        actor: &str,
        scope: &str,
        info: &V,
        event: &str,
    ) -> Result<(Asset, bool)> {
        let values = artifacts::ActiveModel {
            actor: Set(actor.into()),
            scope: Set(scope.into()),
            info: Set(info.clone()),
            event: Set(event.into()),
            ..Default::default()
        };
        let inserted = Assets::insert(values)
            .on_conflict(
                OnConflict::columns([A::Actor, A::Event])
                    .do_nothing()
                    .to_owned(),
            )
            .exec_without_returning(self.connection())
            .await?;
        let r = Assets::find()
            .filter(A::Actor.eq(actor))
            .filter(A::Event.eq(event))
            .one(self.connection())
            .await?
            .ok_or(DOWN)?;
        Ok((
            Asset {
                id: r.id,
                scope: r.scope,
                info: r.info,
            },
            inserted == 1,
        ))
    }
    pub(in crate::release) async fn artifact(&self, id: i64) -> Result<Asset> {
        let r = Assets::find_by_id(id)
            .one(self.connection())
            .await?
            .ok_or(MISSING)?;
        Ok(Asset {
            id: r.id,
            scope: r.scope,
            info: r.info,
        })
    }
    pub(in crate::release) async fn artifacts(&self, a: &Actor, before: i64) -> Result<V> {
        let mut q = Assets::find();
        if !a.unrestricted() {
            let ids = Expr::col((Policies, P::Settings)).get_json_field("hosts");
            let scopes = Policies::find()
                .select_only()
                .column(P::Scope)
                .filter(scope::permitted_targets(a, json_membership(ids)))
                .into_query();
            q = q.filter(A::Scope.in_subquery(scopes));
        }
        if !a.scope.is_empty() {
            q = q.filter(A::Scope.eq(&a.scope));
        }
        Ok(V::Array(q.filter(A::Id.lt(before)).order_by_desc(A::Id).limit(100).all(self.connection()).await?.into_iter().map(|r|json!({"id":r.id,"actor":r.actor,"scope":r.scope,"info":r.info,"event":r.event})).collect()))
    }
    pub(in crate::release) async fn prior_release(
        &self,
        artifact: i64,
    ) -> Result<Option<(i64, String)>> {
        Ok(Releases::find()
            .filter(R::Artifact.eq(artifact))
            .order_by_asc(R::Id)
            .select_only()
            .columns([R::Id, R::State])
            .into_tuple()
            .one(self.connection())
            .await?)
    }
    pub(in crate::release) async fn releases(
        &self,
        a: &Actor,
        id: Option<i64>,
        before: i64,
    ) -> Result<V> {
        let mut query = Releases::find();
        if !a.unrestricted() {
            let ids = Expr::col((Releases, R::Plan))
                .get_json_field("settings")
                .get_json_field("hosts");
            query = query.filter(scope::permitted_targets(a, json_membership(ids)));
        }
        if let Some(id) = id {
            query = query.filter(R::Id.eq(id))
        }
        if !a.scope.is_empty() {
            query = query.filter(R::Scope.eq(&a.scope))
        }
        Ok(V::Array(query.filter(R::Id.lt(before)).order_by_desc(R::Id).limit(100).all(self.connection()).await?.into_iter().map(|r|json!({"id":r.id,"scope":r.scope,"actor":r.actor,"artifact":r.artifact,"plan":r.plan,"state":r.state,"approvals":r.approvals,"cursor":r.cursor,"history":r.history})).collect()))
    }

    pub(in crate::release) async fn new_release(
        &self,
        scope: String,
        actor: String,
        artifact: i64,
        plan: &V,
        state: &str,
    ) -> Result<i64> {
        let r = releases::ActiveModel {
            scope: Set(scope),
            actor: Set(actor),
            artifact: Set(artifact),
            plan: Set(plan.clone()),
            state: Set(state.into()),
            ..Default::default()
        };
        Ok(Releases::insert(r)
            .exec(self.connection())
            .await?
            .last_insert_id)
    }
    pub(in crate::release) async fn acquire(
        &self,
        rid: i64,
        scope: &str,
        service: &str,
        hosts: Vec<String>,
    ) -> Result<()> {
        self.lock_instances(rid, service, hosts).await?;
        let newer = Releases::find()
            .filter(R::Scope.eq(scope))
            .filter(R::Id.gt(rid))
            .filter(R::State.is_not_in(["pending", "rejected"]))
            .one(self.connection())
            .await?;
        ensure(newer.is_none(), CONFLICT)
    }
    pub(in crate::release) async fn approve(&self, id: i64, approvals: V) -> Result<()> {
        saved(
            Releases::update_many()
                .filter(R::Id.eq(id))
                .col_expr(R::Approvals, Expr::value(approvals))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
}

impl ReleaseLedger for Tx {
    async fn release_floor(&self) -> Result<i64> {
        let floor = releases::Entity::find()
            .select_only()
            .column(releases::Column::Id)
            .order_by_desc(releases::Column::Id)
            .into_tuple::<i64>()
            .one(self.connection())
            .await?
            .unwrap_or(0);
        Ok(floor)
    }
}
impl Tx {
    pub(in crate::release) async fn release(&self, id: i64, exclusive: bool) -> Result<Release> {
        let q = Releases::find_by_id(id);
        Ok(if exclusive {
            q.lock_exclusive()
        } else {
            q.lock_shared()
        }
        .one(self.connection())
        .await?
        .ok_or(MISSING)?
        .into())
    }
    pub(in crate::release) async fn transition(
        &self,
        id: i64,
        state: &str,
        index: i32,
        entry: V,
    ) -> Result<()> {
        saved(
            Releases::update_many()
                .filter(R::Id.eq(id))
                .col_expr(R::State, Expr::value(state))
                .col_expr(R::Cursor, Expr::value(index))
                .col_expr(
                    R::History,
                    Expr::col(R::History).concatenate(json!([entry])),
                )
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
}
