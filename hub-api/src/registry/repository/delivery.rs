use super::*;
use crate::registry::{DownloadNodes, Endpoint};
use entity::nodes::{Column as N, Entity};
use std::collections::BTreeMap;
impl DownloadNodes for Tx {
    async fn download_nodes(
        &self,
        ids: Vec<i64>,
        groups: Vec<String>,
    ) -> Result<BTreeMap<i64, Endpoint>> {
        let rows = Entity::find()
            .filter(
                Condition::any()
                    .add(N::Id.is_in(ids))
                    .add(N::Grp.is_in(groups)),
            )
            .select_only()
            .columns([
                N::Id,
                N::Grp,
                N::Name,
                N::Address,
                N::Port,
                N::Enabled,
                N::Revoked,
                N::Ready,
            ])
            .order_by_asc(N::Id)
            .limit(5001)
            .into_tuple::<(i64, String, String, String, i32, bool, bool, bool)>()
            .all(self.connection())
            .await?;
        ensure(
            rows.len() <= 5000,
            Error(Failure::Busy, "node selection too large"),
        )?;
        Ok(rows
            .into_iter()
            .map(
                |(id, group, name, address, port, enabled, revoked, ready)| {
                    (
                        id,
                        Endpoint {
                            group,
                            name,
                            address,
                            port,
                            ready: enabled && !revoked && ready,
                        },
                    )
                },
            )
            .collect())
    }
}
