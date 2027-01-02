use super::entity::{
    routing_drafts as drafts, routing_revisions as revisions, subscription_profiles as profiles,
};
use crate::{domain::*, repository::*};
impl Tx {
    pub(in crate::routing) async fn draft_record(&self, id: i64) -> Result<V> {
        Ok(drafts::Entity::find_by_id(id).one(self.connection()).await?.map_or(V::Null,|d|json!({"plan":d.plan,"revision":d.revision,"body":d.body,"editor":d.editor,"updated_at":d.updated_at})))
    }
    pub(in crate::routing) async fn version_record(&self, id: i64, rev: i64) -> Result<V> {
        Ok(revisions::Entity::find_by_id((id, rev))
            .one(self.connection())
            .await?
            .ok_or(MISSING)?
            .body)
    }
    pub(in crate::routing) async fn plan_timeline(&self, id: i64) -> Result<Vec<V>> {
        projection(self.connection(),"SELECT jsonb_build_object('revision',revision,'name',body->>'name','editor',editor,'published_at',published_at,
 'groups',jsonb_array_length(body->'spec'->'proxyGroups'),'rules',coalesce(jsonb_array_length(body->'spec'->'rules'),0)+coalesce(jsonb_array_length(body->'spec'->'additions'),0)+coalesce(jsonb_array_length(body->'spec'->'policy'->'order'),0))
 FROM routing_revisions WHERE plan=$1 ORDER BY revision DESC LIMIT 100",[id.into()]).await
    }
    pub(in crate::routing) async fn store_draft(
        &self,
        id: i64,
        body: V,
        editor: &str,
    ) -> Result<()> {
        self.connection().execute(statement("INSERT INTO routing_drafts(plan,revision,body,editor) VALUES($1,1,$2,$3)
 ON CONFLICT(plan) DO UPDATE SET body=excluded.body,editor=excluded.editor,revision=routing_drafts.revision+1,updated_at=now()",[id.into(),body.into(),editor.into()])).await?;
        Ok(())
    }
    pub(in crate::routing) async fn record_version(&self, p: &V, editor: &str) -> Result<()> {
        self.connection().execute(statement("INSERT INTO routing_revisions(plan,revision,body,editor) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",[num(p,"id")?.into(),num(p,"revision")?.into(),p.clone().into(),editor.into()])).await?;
        Ok(())
    }
    pub(in crate::routing) async fn clear_draft(&self, id: i64) -> Result<()> {
        drafts::Entity::delete_by_id(id)
            .exec(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::routing) async fn notify_bindings(&self, id: i64) -> Result<()> {
        self.clear_draft(id).await?;
        profiles::Entity::update_many()
            .filter(profiles::Column::RoutingPlanId.eq(id))
            .col_expr(
                profiles::Column::Revision,
                Expr::col(profiles::Column::Revision).add(1),
            )
            .exec(self.connection())
            .await?;
        Ok(())
    }
    pub(in crate::routing) async fn exists_groups(&self, ids: Vec<i64>) -> Result<()> {
        if !ids.is_empty() {
            let listed: i64 = self
                .connection()
                .query_one(statement(
                    "SELECT count(*) FROM node_groups WHERE id=ANY($1)",
                    [ids.clone().into()],
                ))
                .await?
                .ok_or(DOWN)?
                .try_get_by_index(0)?;
            ensure(listed as usize == ids.len(), conflict("missing node group"))?;
        }
        Ok(())
    }
    pub(in crate::routing) async fn studio_inventory(&self, a: &Actor) -> Result<Vec<V>> {
        let nodes=projection(self.connection(),"SELECT jsonb_build_object('id',n.id,'name',n.name,'grp',n.grp,'region_code',n.region_code,
 'group_ids',ARRAY(SELECT group_id FROM node_group_roster WHERE node_id=n.id ORDER BY group_id),
 'ready',n.ready AND n.enabled AND NOT n.revoked,'enabled',n.enabled AND NOT n.revoked,
 'online',n.enabled AND NOT n.revoked AND coalesce(n.seen>$1,false),'version',n.generation,'ack_at',n.ack_at,'kernel',n.kernel_running)
 FROM nodes n WHERE $2 OR (n.grp=ANY($3) AND n.host IS NULL) ORDER BY n.id LIMIT 5001",
 [(now()-crate::config::setting("NODE_OFFLINE_SECONDS",180)).into(),a.unrestricted().into(),a.groups.clone().into()]).await?;
        ensure(
            nodes.len() <= 5000,
            Error(Failure::Busy, "inventory too large"),
        )?;
        Ok(nodes)
    }
}
