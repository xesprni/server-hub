//! Removing a grant must not widen a plan, or turn a rejection into the
//! default selected member of a live group. Keep broken groups editable.
use super::*;
use std::collections::BTreeSet;

fn usable_first(members: &[V], pool: &[V]) -> Result<bool> {
    // Member order matters. Empty selectors contribute no exported option.
    for m in members {
        let found = match string(m, "kind")? {
            "builtin" => return Ok(m["value"] != "REJECT"),
            "group" => return Ok(true), // the referenced group is checked independently
            "node" => pool.iter().any(|n| n["id"] == m["nodeId"]),
            "node_group" => pool.iter().any(|n| {
                n["groups"]
                    .as_array()
                    .is_some_and(|g| g.contains(&m["group_id"]))
            }),
            "filter" => {
                let terms = |key: &str| {
                    serde_json::from_value::<Vec<String>>(m[key].clone()).map_err(|_| BAD)
                };
                !node_filters::matching(
                    pool,
                    string(m, "field")?,
                    string(m, "mode")?,
                    &terms("include")?,
                    &terms("exclude")?,
                    string(m, "sort")?,
                )?
                .is_empty()
            }
            _ => return Err(BAD),
        };
        if found {
            return Ok(true);
        }
    }
    Ok(false)
}

pub(super) async fn rewrite(tx: &Tx, plan: &mut V, id: i64, to: Option<i64>) -> Result<()> {
    let spec = &mut plan["spec"];
    let mut disable = false;
    let mut narrowed = false;
    if let Some(list) = spec.get_mut("node_group_ids").and_then(V::as_array_mut)
        && list.contains(&json!(id))
    {
        list.retain(|i| i != id);
        if let Some(t) = to
            && !list.contains(&json!(t))
        {
            list.push(json!(t))
        }
        narrowed = to.is_none();
        disable = list.is_empty();
    }
    let grant = spec["groupSubscription"].as_i64();
    let scope: Vec<i64> =
        serde_json::from_value(spec.get("node_group_ids").cloned().unwrap_or(json!([])))
            .map_err(|_| BAD)?;
    let mut pool = None;
    if let Some(groups) = spec.get_mut("proxyGroups").and_then(V::as_array_mut) {
        for g in groups {
            let active = g["disabled"] != true;
            // Client-side include-all selectors deliberately allow empty pools.
            let check_scope = narrowed && g["includeAll"] != true;
            let Some(ms) = g["members"].as_array_mut() else {
                continue;
            };
            let mut touched = false;
            let mut seen = BTreeSet::new();
            ms.retain_mut(|m| {
                if m["kind"] != "node_group" {
                    return true;
                }
                if m["group_id"] == id {
                    touched = true;
                    let Some(t) = to else { return false };
                    m["group_id"] = json!(t);
                }
                seen.insert(m["group_id"].as_i64())
            });
            let affected = touched
                || check_scope
                    && ms.iter().any(|m| {
                        matches!(m["kind"].as_str(), Some("node" | "node_group" | "filter"))
                    });
            if active && affected && to.is_none() && !disable {
                if pool.is_none() {
                    pool = Some(tx.remaining_nodes(grant, scope.clone()).await?);
                }
                disable = !usable_first(ms, pool.as_deref().ok_or(DOWN)?).unwrap_or(false);
            }
        }
    }
    if disable {
        plan["enabled"] = json!(false);
    }
    Ok(())
}
