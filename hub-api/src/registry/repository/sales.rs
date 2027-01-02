use super::*;
use crate::registry::SaleGroups;
use entity::nodes::{Column as N, Entity as Nodes};

// Selling a group grants no visibility into its hosts or individual nodes.
// Both the directory and the write-side check use this exact scope.
fn sellable(a: &Actor) -> sea_orm::Select<Nodes> {
    let q = Nodes::find()
        .filter(N::Enabled.eq(true))
        .filter(N::Revoked.eq(false));
    if a.unrestricted() {
        q
    } else {
        q.filter(N::Grp.is_in(&a.groups))
    }
}
impl SaleGroups for Tx {
    async fn sale_groups(&self, a: &Actor) -> Result<Vec<String>> {
        if a.unrestricted() {
            return self.connection().query_all(statement("SELECT slug FROM node_groups g WHERE EXISTS(SELECT FROM node_group_roster m JOIN nodes n ON n.id=m.node_id WHERE m.group_id=g.id AND n.enabled AND NOT n.revoked) UNION SELECT DISTINCT grp FROM nodes WHERE enabled AND NOT revoked AND NOT EXISTS(SELECT FROM node_groups WHERE slug=grp) ORDER BY 1 LIMIT 500",[])).await?.into_iter().map(|r|Ok(r.try_get_by_index(0)?)).collect();
        }
        Ok(sellable(a)
            .select_only()
            .column(N::Grp)
            .distinct()
            .order_by_asc(N::Grp)
            .limit(500)
            .into_tuple()
            .all(self.connection())
            .await?)
    }
    async fn sale_group(&self, a: &Actor, group: &str) -> Result<bool> {
        if a.unrestricted()&&let Some(row)=self.connection().query_one(statement("SELECT EXISTS(SELECT FROM node_group_roster m JOIN nodes n ON m.node_id=n.id WHERE m.group_id=g.id AND n.enabled AND NOT n.revoked) FROM node_groups g WHERE slug=$1 FOR SHARE",[group.into()])).await?{return Ok(row.try_get_by_index(0)?)}
        Ok(sellable(a)
            .select_only()
            .column(N::Grp)
            .filter(N::Grp.eq(group))
            .order_by_asc(N::Id)
            .lock_shared()
            .into_tuple::<String>()
            .one(self.connection())
            .await?
            .is_some())
    }
}
