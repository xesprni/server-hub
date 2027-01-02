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
                N::RegionCode,
                N::Enabled,
                N::Revoked,
                N::Ready,
            ])
            .order_by_asc(N::Id)
            .limit(5001)
            .into_tuple::<(i64, String, String, String, i32, String, bool, bool, bool)>()
            .all(self.connection())
            .await?;
        ensure(
            rows.len() <= 5000,
            Error(Failure::Busy, "node selection too large"),
        )?;
        let ids: Vec<i64> = rows.iter().map(|r| r.0).collect();
        let mut tags = BTreeMap::<i64, Vec<i64>>::new();
        if !ids.is_empty() {
            for row in self.connection().query_all(statement("SELECT node_id,array_agg(group_id ORDER BY group_id) FROM node_group_roster WHERE node_id=ANY($1) GROUP BY node_id",[ids.into()])).await?{
            tags.insert(row.try_get_by_index(0)?,row.try_get_by_index(1)?);
        }
        }
        Ok(rows
            .into_iter()
            .map(
                |(id, group, name, address, port, region, enabled, revoked, ready)| {
                    (
                        id,
                        Endpoint {
                            region,
                            group_ids: tags.remove(&id).unwrap_or_default(),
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
