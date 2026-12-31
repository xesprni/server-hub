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
