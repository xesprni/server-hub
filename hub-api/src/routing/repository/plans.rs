use super::super::domain::{Plan, Spec};
use super::*;
use entity::routing_plans::{ActiveModel, Column as P, Entity, Model};
use sea_orm::ActiveModelTrait;
impl TryFrom<Model> for Plan {
    type Error = Error;
    fn try_from(mut r: Model) -> Result<Self> {
        if r.revision == 1 && r.grp == "default" && r.name == "Mihomo · 默认分流" {
            shared::routing::legacy::project(&mut r.spec);
        }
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
            .filter(P::Grp.ne(""))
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
        let mut q = Entity::find().filter(P::Grp.ne(""));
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
        let q = Entity::find_by_id(id).filter(P::Grp.ne(""));
        if write { q.lock_exclusive() } else { q }
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .try_into()
    }
    // Empty group is outside the API identifier grammar. Release the unique
    // group/name pair and references without adding DELETE privileges.
    pub(in crate::routing) async fn remove_plan(&self, p: &Plan) -> Result<()> {
        let referenced: bool = self
            .connection()
            .query_one(statement(
                "SELECT EXISTS (SELECT FROM portal.plans WHERE routing_id=$1)
             OR EXISTS (SELECT FROM public.routing_links WHERE plan=$1)
             OR EXISTS (SELECT FROM subscription_profiles WHERE routing_plan_id=$1 AND NOT deleted)",
                [p.id.into()],
            ))
            .await?
            .ok_or(MISSING)?
            .try_get_by_index(0)?;
        ensure(!referenced, conflict("plan in use"))?;
        self.notify_bindings(p.id).await?;
        ActiveModel {
            id: Set(p.id),
            grp: Set(String::new()),
            name: Set(p.id.to_string()),
            spec: Set(json!({"deleted":true})),
            revision: Set(p.revision + 1),
            enabled: Set(false),
        }
        .update(self.connection())
        .await?;
        Ok(())
    }
    // Disabling must work with an offline dependency. Do not serialize a
    // redacted plan over the stored definition or return its private fields.
    pub(in crate::routing) async fn deactivate_plan(&self, p: &Plan) -> Result<()> {
        ActiveModel {
            id: Set(p.id),
            revision: Set(p.revision + 1),
            enabled: Set(false),
            ..Default::default()
        }
        .update(self.connection())
        .await?;
        Ok(())
    }
    pub(in crate::routing) async fn using_source(&self, id: i64) -> Result<Vec<Spec>> {
        let values = Entity::find()
            .filter(P::Grp.ne(""))
            .filter(Expr::cust_with_values(
                "spec @> $1::jsonb",
                [json!({"sources":[{"id":id}]}).to_string()],
            ))
            .select_only()
            .column(P::Spec)
            .into_tuple::<V>()
            .all(self.connection())
            .await?;
        values.iter().map(Spec::parse).collect()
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
