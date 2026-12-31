use super::*;
use file_transfers::{Column as F, Entity as Files};
use sea_orm::PaginatorTrait;
use tasks::Column as T;
use transfer_steps::{Column as S, Entity as Steps};
impl Tx {
    pub(in crate::tasks) async fn cancel_parts(&self, id: &str) -> Result<()> {
        self.state_of_transfer(id, "cancelled").await?;
        let keys = Steps::find()
            .select_only()
            .column(S::Task)
            .filter(S::Transfer.eq(id));
        tasks::Entity::update_many()
            .filter(T::Id.in_subquery(keys.into_query()))
            .set(tasks::ActiveModel {
                args: Set(json!({})),
                result: Set(None),
                state: Set("cancelled".into()),
                ..Default::default()
            })
            .exec(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::tasks) async fn transfer_identity(
        &self,
        id: &str,
        owner: Option<&str>,
    ) -> Result<(String, String)> {
        Files::find_by_id(id)
            .select_only()
            .columns([F::Host, F::Service])
            .filter(
                owner
                    .map(|s| F::Actor.eq(s))
                    .unwrap_or_else(|| Expr::value(true)),
            )
            .into_tuple()
            .one(self.connection())
            .await?
            .ok_or(MISSING)
    }

    async fn cancel_matching(&self, host: &str, filter: SimpleExpr) -> Result<()> {
        let ids = Files::find()
            .filter(filter)
            .select_only()
            .column(F::Id)
            .filter(F::Host.eq(host))
            .filter(F::State.is_in(["open", "inspecting"]))
            .filter(F::Expires.gt(now()))
            .order_by_asc(F::Id)
            .lock_exclusive()
            .into_tuple::<String>()
            .all(self.connection())
            .await?;
        if ids.is_empty() {
            return Ok(());
        }
        Files::update_many()
            .filter(F::Id.is_in(&ids))
            .col_expr(F::State, Expr::value("cancelled"))
            .exec(self.connection())
            .await?;
        let keys = Steps::find()
            .select_only()
            .column(S::Task)
            .filter(S::Transfer.is_in(ids));
        tasks::Entity::update_many()
            .filter(T::Id.in_subquery(keys.into_query()))
            .set(tasks::ActiveModel {
                args: Set(json!({})),
                result: Set(None),
                state: Set("cancelled".into()),
                ..Default::default()
            })
            .exec(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::tasks) async fn active_transfers(&self, host: &str) -> Result<u64> {
        Ok(Files::find()
            .filter(F::Host.eq(host))
            .filter(F::Expires.gt(now()))
            .filter(F::State.is_in(["open", "committing", "inspecting"]))
            .count(self.connection())
            .await?)
    }
    pub(in crate::tasks) async fn create_transfer(&self, t: Transfer) -> Result<()> {
        let change = file_transfers::ActiveModel {
            id: Set(t.id),
            actor: Set(t.actor),
            host: Set(t.host),
            service: Set(t.service),
            path: Set(t.path),
            mode: Set(t.mode),
            rev: Set(t.rev),
            instance_rev: Set(t.instance_rev),
            size: Set(t.size),
            version: Set(t.version),
            digest: Set(t.digest),
            expires: Set(t.expires),
            state: Set(t.state),
        };
        Files::insert(change)
            .exec_without_returning(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::tasks) async fn transfer(
        &self,
        id: &str,
        owner: Option<&str>,
    ) -> Result<Transfer> {
        let r = Files::find_by_id(id)
            .filter(
                owner
                    .map(|s| F::Actor.eq(s))
                    .unwrap_or_else(|| Expr::value(true)),
            )
            .lock_exclusive()
            .one(self.connection())
            .await?
            .ok_or(MISSING)?;
        Ok(Transfer {
            id: r.id,
            actor: r.actor,
            host: r.host,
            service: r.service,
            path: r.path,
            mode: r.mode,
            rev: r.rev,
            instance_rev: r.instance_rev,
            size: r.size,
            version: r.version,
            digest: r.digest,
            expires: r.expires,
            state: r.state,
        })
    }
    pub(in crate::tasks) async fn state_of_transfer(&self, id: &str, state: &str) -> Result<()> {
        saved(
            Files::update_many()
                .col_expr(F::State, Expr::value(state))
                .filter(F::Id.eq(id))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
    fn by_task(task: i64) -> sea_orm::sea_query::SelectStatement {
        Steps::find()
            .select_only()
            .column(S::Transfer)
            .filter(S::Task.eq(task))
            .into_query()
    }

    fn parts(id: &str) -> sea_orm::Select<Steps> {
        Steps::find()
            .join(JoinType::InnerJoin, transfer_steps::Relation::Task.def())
            .filter(S::Transfer.eq(id))
    }
    pub(in crate::tasks) async fn progress(&self, id: &str) -> Result<V> {
        let rows = Self::parts(id)
            .select_only()
            .columns([S::Part, S::Task, S::Digest])
            .column(T::State)
            .order_by_asc(S::Part)
            .into_tuple::<(i64, i64, String, String)>()
            .all(self.connection())
            .await?;
        Ok(V::Array(rows.into_iter().map(|(part,task,sha256,state)|json!({"part":part,"task":task,"sha256":sha256,"state":state})).collect()))
    }
    pub(in crate::tasks) async fn part(&self, id: &str, n: i64) -> Result<Option<Part>> {
        let r = Self::parts(id)
            .filter(S::Part.eq(n))
            .select_only()
            .columns([S::Task, S::Digest])
            .column(T::State)
            .expr_as(
                Expr::col((tasks::Entity, T::Result)).is_not_null(),
                "available",
            )
            .into_tuple::<(i64, String, String, bool)>()
            .one(self.connection())
            .await?;
        Ok(r.map(|(id, checksum, state, available)| Part {
            id,
            checksum,
            state,
            available,
        }))
    }
    pub(in crate::tasks) async fn completed_parts(&self, id: &str) -> Result<u64> {
        Ok(Self::parts(id)
            .filter(S::Part.gte(0))
            .filter(T::State.eq("success"))
            .count(self.connection())
            .await?)
    }
    pub(in crate::tasks) async fn track_part(
        &self,
        id: String,
        part: i64,
        task: i64,
        digest: String,
    ) -> Result<()> {
        let step = transfer_steps::ActiveModel {
            transfer: Set(id),
            part: Set(part),
            task: Set(task),
            digest: Set(digest),
        };
        Steps::insert(step)
            .on_conflict(
                OnConflict::columns([S::Transfer, S::Part])
                    .update_columns([S::Task, S::Digest])
                    .to_owned(),
            )
            .exec_without_returning(self.connection())
            .await?;
        Ok(())
    }
}

impl Store {}
impl TransferLifecycle for Tx {
    async fn active_parts(&self, host: &str) -> Result<Vec<String>> {
        Ok(Files::find()
            .select_only()
            .column(F::Id)
            .filter(F::Host.eq(host))
            .filter(F::Mode.eq("write"))
            .filter(F::State.is_in(["open", "committing"]))
            .filter(F::Expires.gt(now()))
            .limit(16)
            .into_tuple()
            .all(self.connection())
            .await?)
    }
    async fn cancel_host_parts(&self, host: &str) -> Result<()> {
        self.cancel_matching(host, Expr::value(true)).await
    }
    async fn cancel_stale_parts(&self, host: &str) -> Result<()> {
        self.cancel_matching(
            host,
            scope::current_binding(
                host,
                Expr::col((Files, F::Service)).into(),
                Expr::col((Files, F::InstanceRev)).into(),
            )
            .not(),
        )
        .await
    }
    async fn transfer_open(&self, task: i64) -> Result<bool> {
        Ok(Files::find()
            .filter(F::Id.in_subquery(Self::by_task(task)))
            .filter(F::Expires.gt(now()))
            .filter(F::State.is_in(["open", "inspecting", "committing"]))
            .one(self.connection())
            .await?
            .is_some())
    }
    async fn transfer_result(
        &self,
        task: i64,
        state: &str,
        meta: Option<(i64, &str)>,
    ) -> Result<()> {
        let mut c = file_transfers::ActiveModel {
            state: Set(state.into()),
            ..Default::default()
        };
        if let Some((size, version)) = meta {
            c.size = Set(size);
            c.version = Set(version.into());
            c.digest = Set(version.into());
        }
        Files::update_many()
            .set(c)
            .filter(F::Id.in_subquery(Self::by_task(task)))
            .filter(F::State.ne("cancelled"))
            .exec(self.connection())
            .await?;
        Ok(())
    }
}

impl FileRetention for Store {
    async fn prune_transfers(&self, at: i64) -> Result<()> {
        file_transfers::Entity::delete_many()
            .filter(file_transfers::Column::Expires.lt(at - 86400))
            .exec(self.connection())
            .await?;
        Ok(())
    }
}
