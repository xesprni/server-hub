mod planning;
pub(crate) mod recovery;
mod workflow;
use super::*;
use crate::release::domain::rollout::*;
use planning::snapshot;
pub(crate) use planning::valid;
pub(crate) use workflow::advance;
fn scope(v: &V) -> Result<String> {
    Ok(format!("{}/{}", key(v, "service")?, key(v, "environment")?))
}
pub(super) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    match op {
        "configure" => planning::configure(tx, a, v).await,
        "artifact" => register(tx, a, v).await,
        "nodePlan" | "nodeDeploy" | "plan" | "release" => {
            a.require("deploy")?;
            let id = num(v, "artifact")?;
            let mut plan = snapshot(tx, a, id).await?;
            if matches!(op, "nodePlan" | "nodeDeploy") {
                a.require("nodes")?;
                let node = tx.node(num(v, "node_id")?).await?;
                ensure(
                    node.enabled
                        && node.host.is_some()
                        && plan["settings"]["service"].as_str() == node.service.as_deref(),
                    DENY,
                )?;
                ensure(
                    plan["targets"].as_array().is_some_and(|list| {
                        list.iter().any(|t| {
                            t["host"].as_str() == node.host.as_deref()
                                && t["nodes"]
                                    .as_array()
                                    .is_some_and(|ns| ns.contains(&json!(node.name)))
                        })
                    }),
                    DENY,
                )?;
                if op == "nodePlan" {
                    plan["node_id"] = v["node_id"].clone();
                }
            }
            if matches!(op, "nodePlan" | "plan") {
                Ok(plan)
            } else {
                workflow::start(tx, a, plan, v).await
            }
        }
        "decide" => workflow::decide(tx, a, v).await,
        "artifacts" => {
            ensure(
                ["register", "deploy", "approve", "exception"]
                    .iter()
                    .any(|p| a.can(p)),
                DENY,
            )?;
            tx.artifacts(a, before(v)).await
        }
        "policies" => {
            a.require("policy")?;
            tx.policies(a, after(v)).await
        }
        _ => {
            ensure(
                ["deploy", "approve", "exception", "register"]
                    .iter()
                    .any(|p| a.can(p)),
                DENY,
            )?;
            let rows = tx.releases(a, v["release_id"].as_i64(), before(v)).await?;
            if op == "detail" {
                ensure(rows[0].is_object(), DENY)?;
                Ok(rows[0].clone())
            } else {
                Ok(rows)
            }
        }
    }
}
async fn register(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    a.require("register")?;
    let scope = scope(v)?;
    a.scoped(&scope)?;
    ensure(shared::digest(string(v, "digest")?), BAD)?;
    for k in ["os", "arch", "version", "config", "event"] {
        key(v, k)?;
    }
    ensure(
        matches!(
            key(v, "kind")?,
            "docker" | "podman" | "compose" | "package" | "github"
        ),
        BAD,
    )?;
    let (asset, new) = tx
        .register_asset(&a.name, &scope, v, key(v, "event")?)
        .await?;
    ensure(asset.info == *v, CONFLICT)?;
    let id = asset.id;
    if !new {
        if let Some((rid, state)) = tx.prior_release(id).await? {
            return Ok(json!({"artifact":id,"id":rid,"state":state}));
        }
    } else if tx.policy(&scope, false).await?.is_some_and(|p| {
        p.settings["mode"] == "approval" || a.can("deploy") && p.settings["mode"] == "auto"
    }) {
        let plan = planning::prepare(tx, a, id, true).await?;
        if plan["exception"] == true {
            return Ok(json!({"artifact":id,"state":"recovery_required"}));
        }
        return workflow::start(tx, a, plan, v).await;
    }
    Ok(json!({"artifact":id}))
}
