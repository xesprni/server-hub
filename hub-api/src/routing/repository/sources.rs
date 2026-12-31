use super::super::domain::Origin;
use super::*;
use entity::routing_sources::{ActiveModel, Column as C, Entity, Model};
use sea_orm::{ActiveModelTrait, PaginatorTrait};
impl TryFrom<Model> for Source {
    type Error = Error;
    fn try_from(m: Model) -> Result<Self> {
        Ok(Self {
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
        for row in p::Entity::find()
            .order_by_asc(p::Column::Id)
            .all(self.connection())
            .await?
        {
            if row.spec["sources"]
                .as_array()
                .is_some_and(|items| items.iter().any(|e| e["id"] == source))
            {
                if actor.group(&row.grp).is_ok() {
                    ids.push(row.id);
                    visible.push(json!({"id":row.id,"group":row.grp,"enabled":row.enabled,"name":row.name,"revision":row.revision}));
                } else {
                    restricted = true;
                }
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
