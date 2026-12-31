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
    if !a.can("subscriptions") || p.spec.group_subscription.is_none() {
        return Ok(None);
    }
    match service::selection(tx, a, &p.group, p.spec.group_subscription).await {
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
    let h = &mut out.health;
    h["structureValid"] = json!(g.structure_valid);
    h["authorized"] = json!(g.authorized);
    h["groupErrors"] = json!(g.errors.len());
    h["groupCount"] = json!(g.groups.len());
    h["depth"] = json!(g.depth);
    if g.authorized {
        h["warnings"] = json!(g.warnings);
    }
    if !g.valid() {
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
    h["pendingReview"] = json!(u64::from(h["needsReview"] == true));
    if h["state"] != "blocked" {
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
        if self.resolved.is_some() {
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
    let snapshot = if p.spec.proxy_groups.is_some() {
        let nodes = pool(tx, a, p).await?;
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
pub async fn protect_references(tx: &Tx, a: &Actor, p: &Plan, row: &mut V) -> Result<()> {
    if p.spec.proxy_groups.is_none()
        || (row["health"]["authorized"] == true && row["health"]["groupErrors"] == 0)
    {
        return Ok(());
    }
    let allowed = if let Some(id) = p.spec.group_subscription
        && a.can("routing")
        && a.can("subscriptions")
    {
        crate::billing::editable_members(tx, a, &p.group, id).await?
    } else {
        None
    };
    if allowed.is_none() {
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
