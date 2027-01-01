use super::*;
use crate::registry::{DownloadNodes, Endpoint};
use std::collections::{BTreeMap, BTreeSet};
pub(crate) struct Grant {
    pub id: i64,
    pub name: String,
    pub nodes: Vec<i64>,
    pub groups: Vec<String>,
    pub credential: String,
    pub expires: i64,
}
pub(super) trait Entitlements {
    async fn assignment(&self, id: i64) -> Result<Option<(Vec<i64>, Vec<String>)>>;
    async fn active_grants(&self, subscription: Option<i64>) -> Result<Vec<Grant>>;
}
pub(crate) struct Selection {
    pub id: i64,
    pub name: String,
    pub nodes: Vec<V>,
    pub credential: String,
    pub expires: i64,
}
fn visible(a: &Actor, groups: &[String], ids: &[i64], inventory: &BTreeMap<i64, Endpoint>) -> bool {
    a.unrestricted()
        || (groups.iter().all(|grp| a.group(grp).is_ok())
            && ids
                .iter()
                .all(|id| inventory.get(id).is_some_and(|n| a.group(&n.group).is_ok())))
}

/// Check references in a saved plan independently of quota, expiry and the
/// subscription switch. This projection cannot authorize a download.
pub(crate) async fn editable_members(
    tx: &Tx,
    a: &Actor,
    group: &str,
    id: i64,
) -> Result<Option<BTreeSet<i64>>> {
    a.require("routing")?;
    a.require("subscriptions")?;
    a.group(group)?;
    let Some((nodes, groups)) = tx.assignment(id).await? else {
        return Ok(None);
    };
    let inventory = tx.download_nodes().await?;
    if !visible(a, &groups, &nodes, &inventory) {
        return Ok(None);
    }
    let whole = groups.iter().any(|s| s == group);
    let ids = nodes.into_iter().collect::<BTreeSet<_>>();
    let members: BTreeSet<_> = inventory
        .into_iter()
        .filter(|(key, n)| n.group == group && n.ready && (whole || ids.contains(key)))
        .map(|(key, _)| key)
        .collect();
    Ok((whole || !members.is_empty()).then_some(members))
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
        // A managed subscription cannot be selected for a second operator
        // link, which would survive rotation of its customer's two tokens.
        if g.name
            .strip_prefix("svc-")
            .is_some_and(|v| v.parse::<uuid::Uuid>().is_ok())
            && !(a.role == "!fulfillment" && a.name == g.name)
        {
            continue;
        }
        if !visible(a, &g.groups, &g.nodes, &inventory) {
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
