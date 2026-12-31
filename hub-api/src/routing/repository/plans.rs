use super::super::domain::{Plan, Spec};
use super::*;
use entity::routing_plans::{ActiveModel, Column as P, Entity, Model};
use sea_orm::ActiveModelTrait;
impl TryFrom<Model> for Plan {
    type Error = Error;
    fn try_from(r: Model) -> Result<Self> {
        Ok(Self {
            reviewer: String::new(),
            id: r.id,
            name: r.name,
            revision: r.revision,
            group: r.grp,
            enabled: r.enabled,
            spec: Spec::parse(&r.spec)?,
        })
    }
}
impl Tx {
    pub(in crate::routing) async fn referenced_plans(&self, ids: &[i64]) -> Result<Vec<Plan>> {
        if ids.is_empty() {
            return Ok(vec![]);
        }
        Entity::find()
            .filter(P::Id.is_in(ids.iter().copied()))
            .all(self.connection())
            .await?
            .into_iter()
            .map(Plan::try_from)
            .collect()
    }
    pub(in crate::routing) async fn reseal_plan(&self, p: &Plan) -> Result<()> {
        ActiveModel {
            id: Set(p.id),
            spec: Set(json!(&p.spec)),
            ..Default::default()
        }
        .update(self.connection())
        .await?;
        Ok(())
    }
    pub(in crate::routing) async fn routing_plans(&self, a: &Actor) -> Result<Vec<Plan>> {
        let mut q = Entity::find();
        if !a.unrestricted() {
            q = q.filter(P::Grp.is_in(&a.groups));
        }
        q.order_by_asc(P::Id)
            .limit(501)
            .all(self.connection())
            .await?
            .into_iter()
            .map(Plan::try_from)
            .collect()
    }
    pub(in crate::routing) async fn routing_plan(&self, id: i64, write: bool) -> Result<Plan> {
        let q = Entity::find_by_id(id);
        if write { q.lock_exclusive() } else { q }
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .try_into()
    }
    pub(in crate::routing) async fn save_plan(&self, p: Plan) -> Result<Plan> {
        let insert = p.id == 0;
        let mut model = ActiveModel {
            grp: Set(p.group),
            name: Set(p.name),
            enabled: Set(p.enabled),
            revision: Set(p.revision + 1),
            spec: Set(json!(p.spec)),
            ..Default::default()
        };
        if insert {
            model.insert(self.connection()).await?.try_into()
        } else {
            model.id = Set(p.id);
            model.update(self.connection()).await?.try_into()
        }
    }
}
