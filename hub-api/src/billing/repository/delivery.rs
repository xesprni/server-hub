use super::*;
use crate::billing::{Entitlements, Grant};
use balances::{Column as B, Entity};
impl Entitlements for Tx {
    async fn active_grants(&self, subscription: Option<i64>) -> Result<Vec<Grant>> {
        let mut q = Entity::find().filter(B::Active.eq(true));
        if let Some(id) = subscription {
            q = q.filter(B::Id.eq(id));
        }
        // Keep bearer link hashes and usage counters out of this projection.
        let rows = q
            .select_only()
            .columns([
                B::Id,
                B::Name,
                B::Nodes,
                B::Groups,
                B::Credential,
                B::Expires,
            ])
            .order_by_desc(B::Id)
            .limit(2001)
            .into_tuple::<(i64, String, Vec<i64>, Vec<String>, String, i64)>()
            .all(self.connection())
            .await?;
        ensure(
            rows.len() <= 2000,
            Error(Failure::Busy, "subscription selection too large"),
        )?;
        Ok(rows
            .into_iter()
            .map(|(id, name, nodes, groups, credential, expires)| Grant {
                id,
                name,
                nodes,
                groups,
                credential,
                expires,
            })
            .collect())
    }
}
