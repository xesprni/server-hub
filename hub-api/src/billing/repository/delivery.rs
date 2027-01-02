use super::*;
use crate::billing::{Entitlements, Grant};
use balances::{Column as B, Entity};
impl Entitlements for Tx {
    async fn read_grants(&self, ids: Option<&[i64]>, secret: bool) -> Result<Vec<Grant>> {
        let mut q = Entity::find();
        if let Some(ids) = ids {
            q = q.filter(B::Id.is_in(ids.iter().copied()))
        }
        if ids.is_none() || secret {
            q = q.filter(B::Active.eq(true))
        }
        // Keep bearer link hashes and usage counters out of this projection.
        let q =
            q.select_only()
                .columns([B::Id, B::Name, B::Nodes, B::Groups, B::Expires, B::Active]);
        let q = if secret {
            q.column(B::Credential)
        } else {
            q.expr(Expr::val(""))
        };
        let rows = q
            .order_by_desc(B::Id)
            .limit(2001)
            .into_tuple::<(i64, String, Vec<i64>, Vec<String>, i64, bool, String)>()
            .all(self.connection())
            .await?;
        ensure(
            rows.len() <= 2000,
            Error(Failure::Busy, "subscription selection too large"),
        )?;
        Ok(rows
            .into_iter()
            .map(
                |(id, name, nodes, groups, expires, active, credential)| Grant {
                    active,
                    id,
                    name,
                    nodes,
                    groups,
                    credential,
                    expires,
                },
            )
            .collect())
    }
}
