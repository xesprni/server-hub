use super::*;
use crate::registry::{DownloadNodes, Endpoint};
use std::collections::{BTreeMap, BTreeSet};
pub(crate) struct Grant {
    pub active: bool,
    pub id: i64,
    pub name: String,
    pub nodes: Vec<i64>,
    pub groups: Vec<String>,
    pub credential: String,
    pub expires: i64,
}
pub(super) trait Entitlements {
    async fn read_grants(&self, ids: Option<&[i64]>, secret: bool) -> Result<Vec<Grant>>;
}
pub(crate) struct Selection {
    pub id: i64,
    pub name: String,
    pub nodes: Vec<V>,
    pub credential: String,
    pub expires: i64,
}
impl Grant {
    // A fulfillment actor is constructed only after checking the original
    // order, plan revision, link and customer. It may follow that one service's
    // effective roster across a migration, never another grant or arbitrary grp.
    fn visible(&self, a: &Actor, inventory: &BTreeMap<i64, Endpoint>) -> bool {
        let service = self
            .name
            .strip_prefix("svc-")
            .is_some_and(|v| v.parse::<uuid::Uuid>().is_ok());
        if service || a.role == "!fulfillment" {
            return service
                && a.role == "!fulfillment"
                && self.name == a.name
                && self.groups.iter().all(|grp| a.group(grp).is_ok());
        }
        a.unrestricted()
            || (self.groups.iter().all(|grp| a.group(grp).is_ok())
                && self
                    .nodes
                    .iter()
                    .all(|id| inventory.get(id).is_some_and(|n| a.group(&n.group).is_ok())))
    }

    // The plan's business group authorizes access to the plan. Node scope
    // comes from the balance projection (explicit ids and named legacy grants).
    fn members<'a>(
        &'a self,
        inventory: &'a BTreeMap<i64, Endpoint>,
    ) -> impl Iterator<Item = (&'a i64, &'a Endpoint)> {
        let ids = self.nodes.iter().copied().collect::<BTreeSet<_>>();
        inventory
            .iter()
            .filter(move |(id, n)| n.ready && (ids.contains(id) || self.groups.contains(&n.group)))
    }
}
/// Per-transaction projection. Only an actual parent download needs a
/// protocol credential. Neither the link list nor provider reads request it.
#[derive(Default)]
pub(crate) struct Roster {
    grants: Vec<Grant>,
    inventory: BTreeMap<i64, Endpoint>,
}
impl Roster {
    pub async fn load(tx: &Tx, ids: impl IntoIterator<Item = i64>) -> Result<Self> {
        let ids = ids
            .into_iter()
            .collect::<BTreeSet<_>>()
            .into_iter()
            .collect::<Vec<_>>();
        if ids.is_empty() {
            return Ok(Self::default());
        }
        Self::read(tx, Some(&ids), false).await
    }
    async fn read(tx: &Tx, ids: Option<&[i64]>, secret: bool) -> Result<Self> {
        let grants = tx.read_grants(ids, secret).await?;
        let nodes = grants
            .iter()
            .flat_map(|g| g.nodes.iter().copied())
            .collect::<BTreeSet<_>>();
        let groups = grants
            .iter()
            .flat_map(|g| g.groups.iter().cloned())
            .collect::<BTreeSet<_>>();
        ensure(
            nodes.len() + groups.len() <= 50000,
            Error(Failure::Busy, "subscription inventory too large"),
        )?;
        let inventory = tx
            .download_nodes(nodes.into_iter().collect(), groups.into_iter().collect())
            .await?;
        Ok(Self { grants, inventory })
    }
    /// Check references in a saved plan independently of quota, expiry and the
    /// subscription switch. This projection cannot authorize a download.
    pub(crate) fn editable_members(
        &self,
        a: &Actor,
        group: &str,
        id: i64,
    ) -> Result<Option<BTreeSet<i64>>> {
        a.require("routing")?;
        a.require("subscriptions")?;
        a.group(group)?;
        let Some(grant) = self.grants.iter().find(|g| g.id == id) else {
            return Ok(None);
        };
        if !grant.visible(a, &self.inventory) {
            return Ok(None);
        }
        let members: BTreeSet<_> = grant.members(&self.inventory).map(|(id, _)| *id).collect();
        Ok((!grant.groups.is_empty() || !members.is_empty()).then_some(members))
    }

    fn select(&self, a: &Actor, group: &str, subscription: Option<i64>) -> Result<Vec<Selection>> {
        a.require("subscriptions")?;
        a.group(group)?;
        let inventory = &self.inventory;
        let mut options = vec![];
        for g in self
            .grants
            .iter()
            .filter(|g| g.active && subscription.is_none_or(|id| g.id == id))
        {
            if !g.visible(a, inventory) {
                continue;
            }
            let mut nodes = Vec::new();
            for (id, n) in g.members(inventory) {
                if subscription.is_none() {
                    nodes.push(V::Null);
                    continue;
                }
                nodes.push(json!({"id":id,"name":n.name,"address":n.address,"port":n.port,"region_code":n.region,"group_ids":n.group_ids}));
            }
            if !nodes.is_empty() {
                options.push(Selection {
                    id: g.id,
                    name: g.name.clone(),
                    nodes,
                    credential: g.credential.clone(),
                    expires: g.expires,
                });
            }
        }
        Ok(options)
    }
    pub(crate) fn one(&self, a: &Actor, group: &str, id: Option<i64>) -> Result<Selection> {
        self.select(a, group, Some(id.ok_or(BAD)?))?
            .pop()
            .ok_or(conflict("no eligible nodes"))
    }
}
pub(crate) async fn select(
    tx: &Tx,
    a: &Actor,
    group: &str,
    subscription: Option<i64>,
) -> Result<Vec<Selection>> {
    a.require("subscriptions")?;
    a.group(group)?;
    let roster = Roster::read(
        tx,
        subscription.as_ref().map(std::slice::from_ref),
        subscription.is_some(),
    )
    .await?;
    roster.select(a, group, subscription)
}
