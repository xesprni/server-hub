use super::*;
use live_events::{ActiveModel, Column as E, Entity as Events};
impl Tx {
    // All issuers observe only committed stamps. Mutations of the relevant actor,
    // role, host and session are locked before this serialization point.
    pub async fn invalidate(&self, kind: &str, target: &str) -> Result<i64> {
        self.serialize("monitor:clock").await?;
        Ok(Events::insert(ActiveModel {
            kind: Set(kind.into()),
            target: Set(target.into()),
            created: Set(now()),
            sent: Set(kind == "settings"),
            ..Default::default()
        })
        .exec(&self.0)
        .await?
        .last_insert_id)
    }
    pub async fn ticket_context(&self, a: &Actor, host: &str, credential: &str) -> Result<V> {
        let session = sessions::Entity::find_by_id(credential)
            .lock_shared()
            .one(&self.0)
            .await?;
        self.serialize("monitor:clock").await?;
        let stamp = Events::find()
            .order_by_desc(E::Id)
            .one(&self.0)
            .await?
            .map_or(0, |e| e.id);
        Ok(
            json!({"host":host,"actor":a.name,"role":a.role,"stamp":stamp,"session":credential,"expires":session.map(|s|s.expires)}),
        )
    }
    pub async fn settings(&self) -> Result<Option<V>> {
        Ok(monitor_settings::Entity::find_by_id(true)
            .lock_exclusive()
            .one(&self.0)
            .await?
            .map(|s| s.settings))
    }
}
impl Store {
    pub async fn invalidations(&self) -> Result<Vec<V>> {
        Ok(Events::find()
            .filter(E::Sent.eq(false))
            .order_by_asc(E::Id)
            .limit(100)
            .all(&self.0)
            .await?
            .into_iter()
            .map(|e| json!({"id":e.id,"kind":e.kind,"target":e.target}))
            .collect())
    }
    pub async fn acknowledge(&self, ids: Vec<i64>) -> Result<()> {
        Events::update_many()
            .filter(E::Id.is_in(ids))
            .col_expr(E::Sent, Expr::value(true))
            .exec(&self.0)
            .await?;
        Ok(())
    }
    pub async fn prune_events(&self, at: i64) -> Result<()> {
        let last = Events::find()
            .select_only()
            .column(E::Id)
            .order_by_desc(E::Id)
            .limit(1);
        Events::delete_many()
            .filter(E::Sent.eq(true))
            .filter(E::Created.lt(at - 3600))
            .filter(E::Id.not_in_subquery(last.into_query()))
            .exec(&self.0)
            .await?;
        Ok(())
    }
}
