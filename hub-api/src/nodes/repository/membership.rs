//! Capture the effective subscription set on both sides of a node write.
//! Do not derive membership from the requested ids alone: changes to a name,
//! region or revocation can also remove an earlier dynamic match.
use super::*;
use std::collections::BTreeSet;
impl Tx {
    pub(in crate::nodes) async fn subscribed_to(&self, node: i64) -> Result<BTreeSet<i64>> {
        self.connection().query_all(statement(
            "WITH roster AS (SELECT coalesce(array_agg(group_id),'{}') ids FROM node_group_roster WHERE node_id=$1)
             SELECT s.id FROM subscriptions s LEFT JOIN subscription_profiles p ON p.subscription_id=s.id
             CROSS JOIN nodes n CROSS JOIN roster r
             WHERE n.id=$1 AND NOT n.revoked AND p.deleted IS NOT TRUE
               AND ((n.grp=ANY(s.groups)) OR
                    ((n.id=ANY(s.nodes) OR p.node_group_ids && r.ids)
                     AND NOT n.id=ANY(coalesce(p.excluded_node_ids,'{}'))))
               AND NOT portal.managed_resource('subscriptions',s.id)",[node.into()]))
          .await?.into_iter().map(|r|Ok(r.try_get_by_index(0)?)).collect()
    }
    pub(in crate::nodes) async fn notify_node(
        &self,
        node: i64,
        before: BTreeSet<i64>,
        metadata: bool,
    ) -> Result<()> {
        let after = self.subscribed_to(node).await?;
        let ids: Vec<i64> = if metadata {
            before.union(&after).copied().collect()
        } else {
            before.symmetric_difference(&after).copied().collect()
        };
        if !ids.is_empty() {
            self.connection().execute(statement(
              "UPDATE subscriptions SET changed=greatest(changed+1,floor(extract(epoch FROM clock_timestamp()))::bigint)
               WHERE id=ANY($1) AND NOT portal.managed_resource('subscriptions',id)",[ids.into()])).await?;
        }
        Ok(())
    }
}
