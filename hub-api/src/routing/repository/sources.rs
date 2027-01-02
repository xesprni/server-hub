use super::super::domain::Origin;
use super::*;
use entity::routing_sources::{ActiveModel, Column as C, Entity, Model};
use sea_orm::{ActiveModelTrait, PaginatorTrait};
#[derive(FromQueryResult)]
struct Selected {
    #[sea_orm(nested)]
    source: Model,
    snapshot_date: Option<String>,
    snapshot_commit: Option<String>,
}
impl TryFrom<Model> for Source {
    type Error = Error;
    fn try_from(m: Model) -> Result<Self> {
        Ok(Self {
            snapshot_date: String::new(),
            snapshot_commit: String::new(),
            id: m.id,
            name: m.name,
            actor: m.actor,
            group: m.grp,
            revision: m.revision,
            draft: m.draft,
            deleted: m.deleted,
            enabled: m.enabled,
            origin: Origin::parse(&m.spec)?,
            active: m.active,
            checked: m.checked,
            synced: m.synced,
            hours: m.hours,
            running: m.running,
            started: m.started,
            error: m.error,
        })
    }
}
impl Tx {
    pub(in crate::routing) async fn last_validation(&self, a: &Actor) -> Result<Option<Source>> {
        let mut q = Entity::find()
            .filter(C::Draft.eq(true))
            .filter(C::Deleted.eq(false))
            .filter(C::Actor.eq(&a.name))
            .filter(C::Started.gt(now() - 1800));
        if !a.unrestricted() {
            q = q.filter(C::Grp.is_in(&a.groups));
        }
        q.order_by_desc(C::Id)
            .one(self.connection())
            .await?
            .map(Source::try_from)
            .transpose()
    }

    pub(in crate::routing) async fn source(&self, id: i64, write: bool) -> Result<Source> {
        let q = Entity::find_by_id(id).filter(C::Deleted.eq(false));
        if write { q.lock_exclusive() } else { q }
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .try_into()
    }
    pub(in crate::routing) async fn selected_sources(&self, ids: Vec<i64>) -> Result<Vec<Source>> {
        // A resync or rollback can change sources.synced without changing
        // the bytes. Use the version's creation time, including for branches.
        Entity::find()
            .join(JoinType::LeftJoin,Entity::belongs_to(versions::Entity)
                .from(C::Active).to(versions::Column::Sha).into())
            .column_as(Expr::cust("to_char(to_timestamp(routing_versions.created) AT TIME ZONE 'UTC','YYYY-MM-DD')"),"snapshot_date")
            .column_as(Expr::cust("routing_versions.summary->>'commit'"),"snapshot_commit")
            .filter(C::Id.is_in(ids))
            .filter(C::Deleted.eq(false))
            .into_model::<Selected>()
            .all(self.connection())
            .await?
            .into_iter()
            .map(|row|{
                let mut s=Source::try_from(row.source)?;
                s.snapshot_date=row.snapshot_date.unwrap_or_default();
                s.snapshot_commit=row.snapshot_commit.unwrap_or_default();
                Ok(s)
            })
            .collect()
    }
    pub(in crate::routing) async fn sources(&self, a: Option<&Actor>) -> Result<Vec<Source>> {
        let mut q = Entity::find().filter(C::Deleted.eq(false));
        if let Some(actor) = a {
            q = q.filter(C::Draft.eq(false));
            if !actor.unrestricted() {
                q = q.filter(
                    Condition::any()
                        .add(C::Grp.eq("*"))
                        .add(C::Grp.is_in(&actor.groups)),
                );
            }
        } else {
            q = q.filter(
                Condition::any().add(C::Running.ne(0)).add(
                    Condition::all()
                        .add(C::Draft.eq(false))
                        .add(C::Enabled.eq(true))
                        .add(C::Hours.gt(0)),
                ),
            );
        }
        q.order_by_asc(C::Id)
            .all(self.connection())
            .await?
            .into_iter()
            .map(Source::try_from)
            .collect()
    }
    pub(in crate::routing) async fn save_source(&self, s: &Source) -> Result<i64> {
        let mut m = ActiveModel {
            name: Set(s.name.clone()),
            actor: Set(s.actor.clone()),
            grp: Set(s.group.clone()),
            revision: Set(s.revision),
            draft: Set(s.draft),
            enabled: Set(s.enabled),
            deleted: Set(s.deleted),
            spec: Set(json!(&s.origin)),
            active: Set(s.active.clone()),
            checked: Set(s.checked),
            synced: Set(s.synced),
            hours: Set(s.hours),
            running: Set(s.running),
            started: Set(s.started),
            error: Set(s.error.clone()),
            ..Default::default()
        };
        if s.id == 0 {
            let busy = Entity::find()
                .filter(C::Actor.eq(&s.actor))
                .filter(C::Draft.eq(true))
                .filter(C::Started.gt(now() - 600))
                .count(self.connection())
                .await?;
            ensure(busy < 12, Error(Failure::Busy, "validation rate limit"))?;
            Ok(m.insert(self.connection()).await?.id)
        } else {
            m.id = Set(s.id);
            Ok(m.update(self.connection()).await?.id)
        }
    }
    pub(in crate::routing) async fn source_impact(&self, source: i64, actor: &Actor) -> Result<V> {
        use entity::{routing_links as l, routing_plans as p};
        let mut visible = vec![];
        let mut ids = vec![];
        let mut restricted = false;
        use p::Column as P;
        let rows = p::Entity::find()
            .filter(P::Grp.ne(""))
            .filter(Expr::cust_with_values(
                "spec @> $1::jsonb",
                [json!({"sources":[{"id":source}]}).to_string()],
            ))
            .select_only()
            .columns([P::Id, P::Grp, P::Enabled, P::Name, P::Revision])
            .order_by_asc(P::Id)
            .into_tuple::<(i64, String, bool, String, i64)>()
            .all(self.connection())
            .await?;
        for (id, group, enabled, name, revision) in rows {
            if actor.group(&group).is_ok() {
                ids.push(id);
                visible.push(json!({"id":id,"group":group,"enabled":enabled,"name":name,"revision":revision}));
            } else {
                restricted = true
            }
        }
        let mut links = vec![];
        if !ids.is_empty() {
            let rows = l::Entity::find()
                .filter(l::Column::Plan.is_in(ids))
                .order_by_asc(l::Column::Id)
                .all(self.connection())
                .await?;
            links=rows.into_iter().map(|r|json!({"id":r.id,"plan":r.plan,"name":r.name,"enabled":r.enabled,"revision":r.revision,"expires":r.expires})).collect();
        }
        Ok(json!({"plans":visible,"links":links,"restricted":restricted}))
    }
}
