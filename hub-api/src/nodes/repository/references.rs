use super::*;
impl Tx {
    pub(in crate::nodes) async fn remaining_nodes(
        &self,
        grant: Option<i64>,
        scope: Vec<i64>,
    ) -> Result<Vec<V>> {
        let rows=projection(self.connection(),
            "SELECT jsonb_build_object('id',n.id,'name',n.name,'region',n.region_code,'groups',r.ids)
             FROM nodes n CROSS JOIN LATERAL(
                SELECT coalesce(array_agg(group_id),'{}') ids FROM node_group_roster WHERE node_id=n.id
             ) r WHERE n.ready AND n.enabled AND NOT n.revoked
             AND ($1::bigint IS NULL OR EXISTS(SELECT FROM balances b WHERE b.id=$1 AND (n.id=ANY(b.nodes) OR n.grp=ANY(b.groups))))
             AND (cardinality($2::bigint[])=0 OR r.ids && $2)
             ORDER BY n.id LIMIT 5001",[grant.into(),scope.into()]).await?;
        ensure(
            rows.len() <= 5000,
            Error(Failure::Busy, "inventory too large"),
        )?;
        Ok(rows)
    }
    pub(in crate::nodes) async fn group_references(&self, id: Option<i64>) -> Result<Vec<V>> {
        projection(self.connection(),r#"WITH plans AS (
   SELECT id,name,spec FROM routing_plans WHERE grp<>''
   UNION SELECT d.plan,d.body->>'name',d.body->'spec' FROM routing_drafts d JOIN routing_plans p ON d.plan=p.id AND p.grp<>''
 ), refs AS (
 SELECT DISTINCT p.id,p.name,x.gid,x.policy FROM plans p CROSS JOIN LATERAL (
   SELECT jsonb_array_elements_text(nullif(p.spec->'node_group_ids','null'))::bigint AS gid,NULL::text AS policy
   UNION SELECT (item->>'group_id')::bigint,grp->>'name' FROM jsonb_array_elements(nullif(p.spec->'proxyGroups','null')) grp
         CROSS JOIN jsonb_array_elements(grp->'members') item WHERE item->>'kind'='node_group'
 ) x)
 SELECT jsonb_build_object('id',g.id,'routing_plans',coalesce((
 SELECT jsonb_agg(jsonb_build_object('id',x.id,'name',x.name,'policy_groups',x.policies) ORDER BY x.id) FROM
 (SELECT id,min(name) name,coalesce(array_agg(DISTINCT policy ORDER BY policy) FILTER(WHERE policy IS NOT NULL),'{}') AS policies FROM refs WHERE gid=g.id GROUP BY id) x),'[]'),
 'subscriptions',coalesce((SELECT jsonb_agg(jsonb_build_object('id',s.id,'name',coalesce(p.display_name,CASE WHEN s.name LIKE 'svc-%' THEN 'MtCloud · '||s.id ELSE s.name END),
 'only',cardinality(s.nodes)=0 AND coalesce(p.node_group_ids,'{}') <@ ARRAY[g.id]
 AND ((p.subscription_id IS NOT NULL AND s.name LIKE 'svc-%') OR s.groups <@ ARRAY[g.slug])) ORDER BY s.id)
 FROM subscriptions s LEFT JOIN subscription_profiles p ON p.subscription_id=s.id WHERE
 (g.id=ANY(p.node_group_ids) OR (g.slug=ANY(s.groups) AND (p.subscription_id IS NULL OR s.name NOT LIKE 'svc-%'))) AND p.deleted IS NOT TRUE),'[]'),
 'commerce_plans',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(x.translations #>> '{zh-CN,title}',x.slug),'product_id',x.id))
 FROM portal.plans p JOIN portal.products x ON x.id=p.product_id WHERE p.group_code=g.slug),'[]'))
 FROM node_groups g WHERE $1::bigint IS NULL OR g.id=$1 ORDER BY g.id"#,[id.into()]).await
    }
    pub(in crate::nodes) async fn rebind_plans(&self, ids: Vec<i64>) -> Result<Vec<V>> {
        projection(self.connection(),"SELECT jsonb_build_object('id',p.id,'revision',p.revision,'name',p.name,'group',p.grp,'enabled',p.enabled,'spec',p.spec,'draft',d.body) FROM routing_plans p LEFT JOIN routing_drafts d ON d.plan=p.id WHERE p.grp<>'' AND p.id=ANY($1) ORDER BY p.id FOR UPDATE OF p",[ids.into()]).await
    }
    pub(in crate::nodes) async fn rebind_plan(
        &self,
        id: i64,
        old: &V,
        new: &V,
        actor: &str,
        moving: &[i64],
    ) -> Result<()> {
        let db = self.connection();
        if old["spec"] != new["spec"] {
            db.execute(statement("INSERT INTO routing_revisions(plan,revision,body,editor) VALUES($1,$2,$3,'system') ON CONFLICT DO NOTHING",[id.into(),old["revision"].as_i64().into(),old.clone().into()])).await?;
            db.execute(statement(
                "UPDATE routing_plans SET spec=$2,revision=revision+1,enabled=$3 WHERE id=$1",
                [
                    id.into(),
                    new["spec"].clone().into(),
                    new["enabled"].as_bool().into(),
                ],
            ))
            .await?;
            if !moving.is_empty() {
                // Only existing managed links that moved in this transaction.
                // A manual edit breaks the chain. Never bridge a different
                // group, changed policy or customer-specific subscription.
                db.execute(statement(
                    "UPDATE subscription_profiles sp SET routing_plan_id=r.id,routing_link_id=l.id,
                       order_revision=CASE WHEN sp.routing_link_id=l.id AND sp.routing_plan_id=r.id
                         AND sp.roster_revision=r.revision-1 THEN sp.order_revision ELSE r.revision-1 END,
                       roster_revision=r.revision
                     FROM routing_links l JOIN routing_plans r ON r.id=l.plan
                     WHERE r.id=$1 AND l.subscription=sp.subscription_id AND sp.subscription_id=ANY($2)
                       AND NOT sp.deleted AND r.enabled AND l.kind='merged'
                       AND NOT (r.spec ? 'proxyGroups') AND r.spec->>'groupSubscription' IS NULL
                       AND r.spec-'node_group_ids'=($3::jsonb-'node_group_ids')
                       AND portal.managed_resource('routing_links',l.id)",
                    [id.into(),moving.to_vec().into(),old["spec"].clone().into()])).await?;
            }
            db.execute(statement(
                "UPDATE subscription_profiles SET revision=revision+1 WHERE routing_plan_id=$1",
                [id.into()],
            ))
            .await?;
            db.execute(statement("INSERT INTO routing_revisions(plan,revision,body,editor) SELECT id,revision,($2::jsonb-'draft')||jsonb_build_object('revision',revision),$3 FROM routing_plans WHERE id=$1",[id.into(),new.clone().into(),actor.into()])).await?;
        }
        db.execute(statement("UPDATE routing_drafts SET body=$2::jsonb||jsonb_build_object('revision',(SELECT revision FROM routing_plans WHERE id=$1)),revision=revision+1,updated_at=now(),editor=$3 WHERE plan=$1",[id.into(),new["draft"].clone().into(),actor.into()])).await?;
        Ok(())
    }
    pub(in crate::nodes) async fn transfer_subscriptions(
        &self,
        id: i64,
        slug: &str,
        to: Option<i64>,
    ) -> Result<()> {
        let db = self.connection();
        db.execute(statement(
            "UPDATE subscriptions s SET changed=greatest(s.changed+1,floor(extract(epoch FROM clock_timestamp()))::bigint)
             WHERE ($2=ANY(s.groups) OR EXISTS(SELECT FROM subscription_profiles p WHERE p.subscription_id=s.id AND NOT p.deleted AND $1=ANY(p.node_group_ids)))
             AND NOT portal.managed_resource('subscriptions',s.id)",[id.into(),slug.into()])).await?;
        db.execute(statement("UPDATE subscription_profiles SET node_group_ids=ARRAY(SELECT DISTINCT x FROM unnest(array_append(array_remove(node_group_ids,$1),$2::bigint)) x WHERE x IS NOT NULL ORDER BY 1),revision=revision+1 WHERE $1=ANY(node_group_ids)",[id.into(),to.into()])).await?;
        // A replacement group may not share a legacy security code. Convert
        // the legacy edge to a real multi-membership grant in the same commit.
        db.execute(statement("INSERT INTO subscription_profiles(subscription_id,display_name,node_group_ids)
        SELECT id,'MtCloud · '||id,CASE WHEN $2::bigint IS NULL THEN ARRAY[]::bigint[] ELSE ARRAY[$2::bigint] END
        FROM subscriptions WHERE $1=ANY(groups) AND portal.managed_resource('subscriptions',id)
        ON CONFLICT DO NOTHING",[slug.into(),to.into()])).await?;
        if let Some(next) = to {
            db.execute(statement("INSERT INTO subscription_profiles(subscription_id,display_name,node_group_ids)
            SELECT id,name,ARRAY[$2::bigint] FROM subscriptions WHERE $1=ANY(groups) AND NOT portal.managed_resource('subscriptions',id)
            ON CONFLICT(subscription_id) DO UPDATE SET node_group_ids=ARRAY(SELECT DISTINCT x FROM unnest(array_append(subscription_profiles.node_group_ids,$2::bigint)) x ORDER BY x),
            revision=subscription_profiles.revision+1",[slug.into(),next.into()])).await?;
        }
        db.execute(statement("UPDATE subscriptions SET groups=array_remove(groups,$1) WHERE $1=ANY(groups) AND NOT portal.managed_resource('subscriptions',id)",[slug.into()])).await?;
        Ok(())
    }
    pub(in crate::nodes) async fn transfer_group(
        &self,
        id: i64,
        slug: &str,
        target: Option<&str>,
        revised: Vec<i64>,
    ) -> Result<()> {
        let db = self.connection();
        // Only current, saleable plan revisions can survive a move. An offer
        // on a different roster can also depend on a plan revised above.
        db.execute(statement(
            "WITH affected AS (
                SELECT p.id, CASE WHEN p.group_code=$1 THEN coalesce($2,'') ELSE p.group_code END AS dest
                FROM portal.plans p WHERE p.group_code=$1 OR p.routing_id=ANY($3)
             ), moved AS (
                UPDATE portal.plans p
                SET group_code=a.dest, routing_id=r.id, routing_revision=r.revision
                FROM affected a JOIN portal.plans old ON old.id=a.id
                LEFT JOIN routing_plans r ON r.id=old.routing_id AND r.grp=a.dest AND r.grp<>''
                   AND r.enabled AND r.revision=old.routing_revision AND NOT (r.spec ? 'proxyGroups')
                   AND r.spec->>'groupSubscription' IS NULL AND r.spec->>'moduleExceptions' IS NULL
                WHERE p.id=a.id RETURNING p.product_id
             )
             UPDATE portal.products SET listed=false,revision=revision+1 WHERE id IN (SELECT product_id FROM moved)",
            [slug.into(),target.into(),revised.into()])).await?;
        entity::node_groups::Entity::delete_by_id(id)
            .exec(db)
            .await?;
        Ok(())
    }
}
