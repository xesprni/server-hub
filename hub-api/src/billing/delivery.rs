use super::*;
use crate::registry::DownloadNodes;
pub(crate) struct Grant {
    pub id: i64,
    pub name: String,
    pub nodes: Vec<i64>,
    pub groups: Vec<String>,
    pub credential: String,
    pub expires: i64,
}
pub(super) trait Entitlements {
    async fn active_grants(&self, subscription: Option<i64>) -> Result<Vec<Grant>>;
}
pub(crate) struct Selection {
    pub id: i64,
    pub name: String,
    pub nodes: Vec<V>,
    pub credential: String,
    pub expires: i64,
}
/// Use the original balance view. The caller selects a single business group.
/// A shared protocol credential must never grant a restricted operator access to another group.
pub(crate) async fn select(
    tx: &Tx,
    a: &Actor,
    group: &str,
    subscription: Option<i64>,
) -> Result<Vec<Selection>> {
    a.require("subscriptions")?;
    a.group(group)?;
    let grants = tx.active_grants(subscription).await?;
    let inventory = tx.download_nodes().await?;
    let mut options = vec![];
    for g in grants {
        if !a.unrestricted()
            && (!g.groups.iter().all(|grp| a.group(grp).is_ok())
                || !g.nodes.iter().all(|node| {
                    inventory
                        .get(node)
                        .is_some_and(|n| a.group(&n.group).is_ok())
                }))
        {
            continue;
        }
        let whole = g.groups.iter().any(|grp| grp == group);
        let ids = g.nodes.iter().collect::<std::collections::BTreeSet<_>>();
        let mut nodes = Vec::new();
        for (id, n) in &inventory {
            if n.group == group && n.ready && (whole || ids.contains(id)) {
                if subscription.is_none() {
                    nodes.push(V::Null);
                    continue;
                }
                nodes.push(json!({"id":id,"name":n.name,"address":n.address,"port":n.port}));
            }
        }
        if !nodes.is_empty() {
            options.push(Selection {
                id: g.id,
                name: g.name,
                nodes,
                credential: g.credential,
                expires: g.expires,
            });
        }
    }
    Ok(options)
}
