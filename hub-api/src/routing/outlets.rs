//! Current node authorization is never inferred from a rule-cache hit.
use super::*;
use domain::{
    Plan, Source,
    proxy::{self, Resolution},
};
use std::sync::Arc;
pub type Snapshot = (String, Arc<Resolution>);
pub struct Outcome {
    pub health: V,
    pub resolved: Option<Arc<Resolution>>,
    pub binding: String,
    pub proof: Option<String>,
    pub decision: Option<String>,
}
pub fn stamp(nodes: Option<&[V]>) -> String {
    hash(json!(nodes).to_string())
}
pub async fn pool(tx: &Tx, a: &Actor, p: &Plan) -> Result<Option<Vec<V>>> {
    let roster = crate::billing::Roster::load(tx, p.spec.group_subscription).await?;
    members(&roster, a, p)
}
pub fn members(roster: &crate::billing::Roster, a: &Actor, p: &Plan) -> Result<Option<Vec<V>>> {
    if !a.can("subscriptions") || p.spec.group_subscription.is_none() {
        return Ok(None);
    }
    match roster.one(a, &p.group, p.spec.group_subscription) {
        Ok(grant) => Ok(Some(grant.nodes)),
        Err(e) if e == DENY || e == MISSING || e.0 == Failure::Conflict => Ok(None),
        Err(e) => Err(e),
    }
}
pub fn seal(p: &Plan, s: &[Source], binding: &str) -> Result<String> {
    if p.spec.proxy_groups.is_none() {
        return review::seal(p, s);
    }
    let mut draft = p.clone();
    draft.spec.accepted.clear();
    download::seal(
        "group-review",
        &format!("{binding}/{}", review::key(&draft, s)),
    )
}
// A selector-only plan can take a subscription at issuance. Project the
// grant into a request-local copy before graph resolution, proof and review.
// A stored binding, static node or legacy template always keeps its old scope.
pub fn selectable(p: &Plan) -> bool {
    p.spec.group_subscription.is_none()
        && p.spec
            .distribution
            .as_ref()
            .is_some_and(|d| d.select_subscription)
        && p.spec.proxy_groups.iter().flatten().all(|group| {
            group.members.iter().all(|m| {
                matches!(
                    m,
                    proxy::Member::Builtin { .. }
                        | proxy::Member::Group { .. }
                        | proxy::Member::NodeGroup { .. }
                        | proxy::Member::Filter { .. }
                )
            })
        })
}
pub fn for_link(mut p: Plan, subscription: Option<i64>) -> Plan {
    if selectable(&p) {
        p.spec.group_subscription = subscription;
    }
    p
}
pub fn requested(p: Plan, v: &V) -> Plan {
    if v["kind"] == "merged" {
        for_link(p, v["subscription"].as_i64())
    } else {
        p
    }
}
pub fn evaluate(p: &Plan, s: &[Source], health: V, snapshot: Option<Snapshot>) -> Result<Outcome> {
    let mut out = Outcome {
        health,
        resolved: None,
        binding: String::new(),
        proof: None,
        decision: None,
    };
    if p.spec.proxy_groups.is_none() {
        return Ok(out);
    }
    let (stamp, g) = snapshot.ok_or(CONFLICT)?;
    // Only client-side selectors with no account or static node references
    // can be edited before a subscription exists. They grant no delivery.
    let unbound = p.spec.distribution.is_some()
        && p.spec.group_subscription.is_none()
        && g.structure_valid
        && p.spec.proxy_groups.iter().flatten().all(|group| {
            group.members.iter().all(|m| {
                matches!(
                    m,
                    proxy::Member::Builtin { .. }
                        | proxy::Member::Group { .. }
                        | proxy::Member::NodeGroup { .. }
                        | proxy::Member::Filter { .. }
                )
            })
        });
    let h = &mut out.health;
    h["structureValid"] = json!(g.structure_valid);
    h["authorized"] = json!(g.authorized);
    h["groupErrors"] = json!(g.errors.len());
    h["groupCount"] = json!(g.groups.len());
    h["depth"] = json!(g.depth);
    if g.authorized {
        h["warnings"] = json!(g.warnings);
    }
    if unbound && selectable(p) {
        h["selectSubscription"] = json!(true);
    } else if unbound {
        h["templateOnly"] = json!(true);
        h["formats"] = json!([]);
    } else if !g.valid() {
        h["state"] = json!("blocked");
        h["formats"] = json!([]);
    }
    let changed = h["converted"].as_u64().unwrap_or_default() > 0
        || h["excluded"].as_u64().unwrap_or_default() > 0;
    if changed && g.authorized {
        let current = seal(p, s, &stamp)?;
        if current != p.spec.accepted {
            if g.valid() && h["state"] != "blocked" {
                out.decision = Some(current);
            }
            h["needsReview"] = json!(true);
            h["state"] = json!("blocked");
        }
    }
    if h["state"] == "blocked" {
        h["formats"] = json!([])
    }
    h["pendingReview"] = json!(u64::from(h["needsReview"] == true));
    if h["state"] != "blocked" && !unbound {
        out.proof = Some(download::seal(
            "members",
            &format!("{stamp}/{}", review::key(p, s)),
        )?);
    }
    out.binding = stamp;
    out.resolved = Some(g);
    Ok(out)
}
impl Outcome {
    pub fn confirm(&self, v: &V) -> Result<()> {
        ensure(self.health["state"] != "blocked", CONFLICT)?;
        if self.resolved.is_some()
            && self.health["templateOnly"] != true
            && self.health["selectSubscription"] != true
        {
            ensure(
                self.proof.is_some() && v["groupProof"] == json!(self.proof),
                CONFLICT,
            )?;
        }
        Ok(())
    }
    pub fn present(&self, report: &mut V, mi: bool) -> Result<()> {
        report["health"] = self.health.clone();
        if let Some(layout) = &self.resolved {
            report["groupResolution"] = json!(layout);
            report["valid"] = json!(self.health["state"] != "blocked");
            report["groupProof"] = json!(self.proof);
            report["reviewProof"] = json!(self.decision);
            if layout.valid() {
                let content = proxy::config(layout, mi)?;
                let fragment = if mi {
                    serde_yaml_ng::to_string(&json!({"proxy-groups":content})).map_err(|_| DOWN)?
                } else {
                    content.as_str().ok_or(BAD)?.to_owned()
                };
                report["groupPreview"] = json!(fragment);
            }
        }
        Ok(())
    }
}
pub async fn live(tx: &Tx, a: &Actor, p: &Plan, s: &[Source], health: V) -> Result<Outcome> {
    let roster = crate::billing::Roster::load(tx, p.spec.group_subscription).await?;
    current(&roster, a, p, s, health)
}
pub fn current(
    roster: &crate::billing::Roster,
    a: &Actor,
    p: &Plan,
    s: &[Source],
    health: V,
) -> Result<Outcome> {
    let snapshot = if p.spec.proxy_groups.is_some() {
        let nodes = members(roster, a, p)?;
        let snapshot = prepare::graph(&review::key(p, s))?;
        ensure(stamp(nodes.as_deref()) == snapshot.0, CONFLICT)?;
        Some(snapshot)
    } else {
        None
    };
    let mut status = evaluate(p, s, health, snapshot)?;
    if let Some(g) = &status.resolved {
        status.health["access"] = json!(if !a.can("subscriptions") {
            "denied"
        } else if p.spec.group_subscription.is_none() {
            "unbound"
        } else if !g.authorized {
            "unavailable"
        } else {
            "verified"
        });
    }
    Ok(status)
}
pub fn protect_references(
    roster: &crate::billing::Roster,
    a: &Actor,
    p: &Plan,
    row: &mut V,
) -> Result<()> {
    if p.spec.proxy_groups.is_none()
        || (row["health"]["authorized"] == true && row["health"]["groupErrors"] == 0)
    {
        return Ok(());
    }
    let allowed = if let Some(id) = p.spec.group_subscription
        && a.can("routing")
        && a.can("subscriptions")
    {
        roster.editable_members(a, &p.group, id)?
    } else {
        None
    };
    if allowed.is_none() && p.spec.group_subscription.is_some() {
        row["spec"]["groupSubscription"] = V::Null;
    }
    if let Some(groups) = row["spec"]["proxyGroups"].as_array_mut() {
        for group in groups {
            if let Some(members) = group["members"].as_array_mut() {
                for m in members {
                    if m["kind"] == "node"
                        && !allowed.as_ref().is_some_and(|ids| {
                            m["nodeId"].as_i64().is_some_and(|id| ids.contains(&id))
                        })
                    {
                        m["nodeId"] = json!(0);
                    }
                }
            }
        }
    }
    Ok(())
}
