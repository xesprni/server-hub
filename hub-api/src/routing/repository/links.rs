use super::super::domain::Link;
use super::*;
use entity::{
    routing_links::{ActiveModel, Column as L, Entity, Model},
    routing_plans,
};
use sea_orm::ActiveModelTrait;
impl From<Model> for Link {
    fn from(r: Model) -> Self {
        Self {
            id: r.id,
            name: r.name,
            plan: r.plan,
            revision: r.revision,
            owner: r.owner,
            enabled: r.enabled,
            expires: r.expires,
            kind: r.kind,
            path: r.path,
            digest: r.digest,
            subscription: r.subscription,
        }
    }
}
impl Tx {
    pub(in crate::routing) async fn link_for_review(&self, id: i64) -> Result<Link> {
        Ok(Entity::find_by_id(id)
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .into())
    }
    pub(in crate::routing) async fn related_links(&self, ids: &[i64]) -> Result<Vec<Link>> {
        if ids.is_empty() {
            return Ok(vec![]);
        }
        Ok(Entity::find()
            .filter(L::Plan.is_in(ids.iter().copied()))
            .all(self.connection())
            .await?
            .into_iter()
            .map(Link::from)
            .collect())
    }
    pub(in crate::routing) async fn routing_links(&self, a: &Actor) -> Result<Vec<Link>> {
        let mut allowed = routing_plans::Entity::find()
            .select_only()
            .column(routing_plans::Column::Id)
            .filter(routing_plans::Column::Grp.ne(""));
        if !a.unrestricted() {
            allowed = allowed.filter(routing_plans::Column::Grp.is_in(&a.groups));
        }
        Ok(Entity::find()
            .filter(L::Plan.in_subquery(allowed.into_query()))
            .order_by_desc(L::Id)
            .limit(501)
            .all(self.connection())
            .await?
            .into_iter()
            .map(Link::from)
            .collect())
    }
    pub(in crate::routing) async fn lookup_link(&self, digest: &str) -> Result<Link> {
        Ok(Entity::find()
            .filter(L::Digest.eq(digest))
            .filter(L::Enabled.eq(true))
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .into())
    }
    pub(in crate::routing) async fn read_link(&self, id: i64) -> Result<Link> {
        Ok(Entity::find_by_id(id)
            .filter(L::Enabled.eq(true))
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .into())
    }
    pub(in crate::routing) async fn lock_link(&self, id: i64) -> Result<Link> {
        Ok(Entity::find_by_id(id)
            .lock_exclusive()
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .into())
    }
    pub(in crate::routing) async fn save_link(
        &self,
        item: Link,
        digest: Option<String>,
    ) -> Result<i64> {
        let mut row = ActiveModel {
            plan: Set(item.plan),
            owner: Set(item.owner),
            name: Set(item.name),
            kind: Set(item.kind),
            path: Set(item.path),
            subscription: Set(item.subscription),
            expires: Set(item.expires),
            enabled: Set(item.enabled),
            revision: Set(item.revision + 1),
            ..Default::default()
        };
        if let Some(hash) = digest {
            row.digest = Set(hash);
        }
        if item.id == 0 {
            Ok(row.insert(self.connection()).await?.id)
        } else {
            row.id = Set(item.id);
            Ok(row.update(self.connection()).await?.id)
        }
    }
}

impl Tx {
    pub(in crate::routing) async fn managed_link(&self, id: i64) -> Result<bool> {
        let row = self
            .connection()
            .query_one(statement(
                "SELECT portal.managed_resource('routing_links',$1)",
                [id.into()],
            ))
            .await?
            .ok_or(MISSING)?;
        Ok(row.try_get_by_index(0)?)
    }
    pub(in crate::routing) async fn check_binding(
        &self,
        id: i64,
        sub: i64,
        group: &str,
        revision: i64,
    ) -> Result<bool> {
        let row = self
            .connection()
            .query_one(statement(
                "SELECT portal.check_binding($1,$2,$3,public.service_order_revision($2,$1,l.plan,$4))
                 FROM routing_links l WHERE l.id=$1 AND l.subscription=$2",
                [id.into(), sub.into(), group.into(), revision.into()],
            ))
            .await?
            .ok_or(MISSING)?;
        Ok(row.try_get_by_index(0)?)
    }
}
