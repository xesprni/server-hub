use crate::{domain::*, repository::*};
impl Tx {
    pub(in crate::routing) async fn customer_subs(&self, id: uuid::Uuid) -> Result<V> {
        Ok(V::Array(projection(self.connection(),"SELECT jsonb_build_object('id',subscription_id,'name',display_name) FROM subscription_profiles WHERE customer_id=$1 AND NOT deleted ORDER BY subscription_id DESC LIMIT 500",[id.into()]).await?))
    }
    pub(in crate::routing) async fn profile_list(
        &self,
        ids: Vec<i64>,
        customers: bool,
        actor: &str,
    ) -> Result<Vec<V>> {
        projection(self.connection(),r#"SELECT jsonb_build_object('id',s.id,'display_name',coalesce(p.display_name,CASE WHEN s.name ~* '^(svc-)?[a-f0-9-]{36}$' THEN '订阅 · '||s.id ELSE s.name END),
 'managed',portal.managed_resource('subscriptions',s.id),'customer_id',c.id,'customer_summary',CASE WHEN c.id IS NOT NULL THEN jsonb_build_object('id',c.id,'name',coalesce(nullif(c.nickname,''),c.email)) END,
 'remark',coalesce(p.remark,''),'revision',coalesce(p.revision,0),'explicit_node_ids',s.nodes,'excluded_node_ids',coalesce(p.excluded_node_ids,'{}'),
 'node_group_ids',ARRAY(SELECT g.id FROM node_groups g WHERE g.id=ANY(p.node_group_ids) OR (g.slug=ANY(s.groups) AND (p.subscription_id IS NULL OR s.name NOT LIKE 'svc-%')) ORDER BY g.id),
 'node_groups',coalesce((SELECT jsonb_agg(jsonb_build_object('id',g.id,'name',g.name,'slug',g.slug,'color',g.color) ORDER BY g.id) FROM node_groups g WHERE g.id=ANY(p.node_group_ids) OR (g.slug=ANY(s.groups) AND (p.subscription_id IS NULL OR s.name NOT LIKE 'svc-%'))),'[]'),
 'routing_plan_id',r.id,'routing_plan_summary',CASE WHEN r.id IS NOT NULL THEN jsonb_build_object('id',r.id,'name',r.name,'revision',r.revision,'client',r.spec->>'client','enabled',r.enabled) END)
 FROM subscriptions s LEFT JOIN subscription_profiles p ON p.subscription_id=s.id
 LEFT JOIN portal.customer_directory c ON $2 AND c.id=coalesce(p.customer_id,CASE WHEN $2 AND s.name LIKE 'svc-%' THEN (portal.customer_ops('customers.binding.detail',jsonb_build_object('resource',s.id),$3,ARRAY[]::text[],true)->>'customer_id')::uuid END)
 LEFT JOIN routing_plans r ON r.id=coalesce(p.routing_plan_id,(SELECT l.plan FROM routing_links l WHERE l.subscription=s.id AND l.owner=s.name ORDER BY l.id DESC LIMIT 1))
 WHERE s.id=ANY($1) AND p.deleted IS NOT TRUE ORDER BY s.id DESC"#,[ids.into(),customers.into(),actor.into()]).await
    }
    pub(in crate::routing) async fn checkout_choices(&self) -> Result<V> {
        projection(self.connection(),"SELECT jsonb_build_object(
 'customers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',c.id,'name',coalesce(nullif(c.nickname,''),c.email))) FROM (SELECT id,nickname,email FROM portal.customer_directory WHERE NOT frozen ORDER BY created_at DESC LIMIT 500) c),'[]'),
 'offers',coalesce((SELECT jsonb_agg(jsonb_build_object('id',p.id,'name',coalesce(x.translations #>> '{zh-CN,title}',x.slug),'quota',p.quota_gb,'days',p.period_days,'group',g.id,'plan',p.routing_id)) FROM portal.plans p JOIN portal.products x ON x.id=p.product_id JOIN node_groups g ON g.slug=p.group_code
 LEFT JOIN routing_plans r ON r.id=p.routing_id
 WHERE x.listed AND (p.routing_id IS NULL OR (r.enabled AND r.grp=p.group_code AND r.revision=p.routing_revision
 AND NOT (r.spec ? 'proxyGroups') AND r.spec->>'groupSubscription' IS NULL AND r.spec->>'moduleExceptions' IS NULL
 AND NOT EXISTS(SELECT FROM jsonb_array_elements(r.spec->'sources') binding WHERE NOT EXISTS(
 SELECT FROM routing_sources src WHERE src.id=(binding->>'id')::bigint AND src.enabled AND NOT src.deleted AND NOT src.draft AND src.active<>'' AND src.grp IN ('*',r.grp)))
 ))),'[]'))",[]).await?.pop().ok_or(DOWN)
    }
    pub(in crate::routing) async fn save_profile(
        &self,
        id: i64,
        v: &V,
        link: Option<i64>,
    ) -> Result<()> {
        let customer = v["customer_id"]
            .as_str()
            .map(|s| s.parse::<uuid::Uuid>().map_err(|_| BAD))
            .transpose()?;
        let result=self.connection().execute(statement("INSERT INTO subscription_profiles(subscription_id,display_name,remark,customer_id,node_group_ids,excluded_node_ids,routing_plan_id,routing_link_id)
 SELECT $1,$2,$3,$4,ARRAY(SELECT jsonb_array_elements_text($5)::bigint),ARRAY(SELECT jsonb_array_elements_text($6)::bigint),$7,$8
 WHERE $4::uuid IS NULL OR EXISTS(SELECT FROM portal.customer_directory WHERE id=$4 AND NOT frozen)
 ON CONFLICT(subscription_id) DO UPDATE SET display_name=excluded.display_name,remark=excluded.remark,customer_id=excluded.customer_id,
 node_group_ids=excluded.node_group_ids,excluded_node_ids=excluded.excluded_node_ids,routing_plan_id=excluded.routing_plan_id,routing_link_id=excluded.routing_link_id,revision=subscription_profiles.revision+1 WHERE NOT subscription_profiles.deleted",
 [id.into(),v["display_name"].as_str().into(),v["remark"].as_str().unwrap_or("").into(),customer.into(),v["node_group_ids"].clone().into(),v["excluded_node_ids"].clone().into(),v["routing_plan_id"].as_i64().into(),link.into()])).await?;
        ensure(result.rows_affected() == 1, CONFLICT)
    }
    pub(in crate::routing) async fn access_record(&self, id: i64) -> Result<V> {
        projection(self.connection(),"SELECT jsonb_build_object('seed',s.token,'plan',p.routing_plan_id,'route',p.routing_link_id,'path',l.path,'enabled',l.enabled,'digest',l.digest)
 FROM subscriptions s LEFT JOIN subscription_profiles p ON p.subscription_id=s.id LEFT JOIN routing_links l ON l.id=p.routing_link_id
 WHERE s.id=$1 AND p.deleted IS NOT TRUE AND NOT portal.managed_resource('subscriptions',s.id)",[id.into()]).await?.pop().ok_or(MISSING)
    }
    pub(in crate::routing) async fn retire_subscription(&self, id: i64) -> Result<()> {
        let db = self.connection();
        db.execute(statement("UPDATE subscriptions SET enabled=false,groups='{}',nodes='{}',changed=extract(epoch FROM now())::bigint WHERE id=$1",[id.into()])).await?;
        db.execute(statement("INSERT INTO subscription_profiles(subscription_id,display_name,deleted) VALUES($1,'',true) ON CONFLICT(subscription_id) DO UPDATE SET deleted=true,node_group_ids='{}',routing_plan_id=NULL,routing_link_id=NULL",[id.into()])).await?;
        db.execute(statement(
            "UPDATE routing_links SET enabled=false,revision=revision+1 WHERE subscription=$1",
            [id.into()],
        ))
        .await?;
        Ok(())
    }
    pub(in crate::routing) async fn resync_subscription(
        &self,
        id: i64,
        node: i64,
        cooldown: i64,
    ) -> Result<bool> {
        use super::entity::subscription_resyncs as requests;
        let db = self.connection();
        // Lock the node in the inner query before taking the subscription
        // lock, matching node edits. Reauthorize even on cooldown retries.
        let pair=db.query_one(statement(
            "SELECT portal.managed_resource('subscriptions',s.id)
             FROM (SELECT id,grp,applied_ids FROM nodes WHERE id=$2 AND NOT revoked FOR NO KEY UPDATE) n
             CROSS JOIN subscriptions s JOIN balances b ON b.id=s.id
             WHERE s.id=$1
               AND NOT EXISTS(SELECT FROM subscription_profiles p WHERE p.subscription_id=s.id AND p.deleted)
               AND (n.id=ANY(b.nodes) OR n.grp=ANY(b.groups) OR s.id=ANY(n.applied_ids))
             FOR SHARE OF s",
            [id.into(),node.into()])).await?.ok_or(MISSING)?;
        ensure(!pair.try_get_by_index::<bool>(0)?, DENY)?;
        let admitted=requests::Entity::insert(requests::ActiveModel{
            subscription_id:Set(id),node_id:Set(node),..Default::default()
        }).on_conflict(OnConflict::columns([requests::Column::SubscriptionId,requests::Column::NodeId])
            .value(requests::Column::RequestedAt,Expr::cust("statement_timestamp()"))
            .action_and_where(Expr::cust_with_values("subscription_resyncs.requested_at <= statement_timestamp() - $1::bigint * interval '1 second'",[cooldown]))
            .to_owned()).exec_without_returning(db).await?;
        if admitted == 0 {
            return Ok(false);
        }
        saved(
            db.execute(statement(
                "UPDATE nodes SET synced=0,credential_proofs=credential_proofs-($1::bigint::text)
             WHERE id=$2 AND NOT revoked",
                [id.into(), node.into()],
            ))
            .await?
            .rows_affected(),
        )?;
        Ok(true)
    }
}
