use super::*;
use domain::{Plan, proxy};
use std::collections::{BTreeMap, BTreeSet};
fn ids(v: &V, k: &str) -> Result<BTreeSet<i64>> {
    let vals: Vec<i64> =
        serde_json::from_value(v.get(k).cloned().unwrap_or(json!([]))).map_err(|_| BAD)?;
    ensure(vals.len() <= 500 && vals.iter().all(|id| *id > 0), BAD)?;
    Ok(vals.into_iter().collect())
}
pub fn selected(v: &V, n: &V) -> bool {
    let has = |key: &str| v[key].as_array().is_some_and(|ids| ids.contains(&n["id"]));
    let scope = v["groups"]
        .as_array()
        .is_some_and(|keys| keys.contains(&n["grp"]));
    has("nodes") || scope
}
fn matrix(plan: &Plan, nodes: &[V]) -> Result<Vec<V>> {
    let Some(groups) = &plan.spec.proxy_groups else {
        return Ok(vec![]);
    };
    let g = proxy::resolve(&plan.spec, Some(nodes))?;
    let mut result = vec![];
    for group in groups.iter().filter(|g| !g.disabled) {
        if !(group.include_all
            || group.members.iter().any(|m| {
                matches!(
                    m,
                    proxy::Member::NodeGroup { .. }
                        | proxy::Member::Filter { .. }
                        | proxy::Member::Node { .. }
                )
            }))
        {
            continue;
        }
        let row = g.groups.iter().find(|x| x["id"] == group.id).ok_or(DOWN)?;
        let choices = row["ordered"]
            .as_array()
            .ok_or(DOWN)?
            .iter()
            .filter_map(V::as_str)
            .collect::<BTreeSet<_>>();
        let count = nodes
            .iter()
            .filter(|n| {
                choices
                    .contains(format!("{}-{}", n["name"].as_str().unwrap_or(""), n["id"]).as_str())
            })
            .count();
        result.push(json!({"id":group.id,"name":group.name,"count":count,"status":if count>0{"covered"}else if !choices.is_empty()||group.include_all{"fallback"}else{"empty"}}));
    }
    Ok(result)
}
pub fn summarize(nodes: &[V], plan: Option<&Plan>) -> Result<V> {
    let mut regions = BTreeMap::new();
    for n in nodes {
        *regions.entry(string(n, "region_code")?).or_insert(0) += 1;
    }
    let mut coverage = vec![];
    if let Some(p) = plan {
        let eligible = nodes
            .iter()
            .filter(|n| n["ready"] == true)
            .cloned()
            .collect::<Vec<_>>();
        coverage = matrix(p, &eligible)?;
    }
    let warning = coverage
        .iter()
        .filter(|row| row["status"] != "covered")
        .count();
    Ok(
        json!({"total_count":nodes.len(),"online_count":nodes.iter().filter(|n|n["online"]==true).count(),"region_counts":regions,"coverage":coverage,"coverage_warning_count":warning}),
    )
}
pub async fn preview(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    let nodes = tx.studio_inventory(a).await?;
    let groups = ids(v, "node_group_ids")?;
    tx.exists_groups(groups.iter().copied().collect()).await?;
    let explicit = ids(v, "explicit_node_ids")?;
    let exclude = ids(v, "excluded_node_ids")?;
    ensure(
        explicit
            .iter()
            .chain(&exclude)
            .all(|id| nodes.iter().any(|n| n["id"] == *id)),
        BAD,
    )?;
    let selected = nodes
        .iter()
        .filter(|n| {
            let id = n["id"].as_i64().unwrap_or_default();
            !exclude.contains(&id)
                && (explicit.contains(&id)
                    || n["group_ids"]
                        .as_array()
                        .is_some_and(|all| groups.iter().any(|id| all.contains(&json!(id)))))
        })
        .cloned()
        .collect::<Vec<_>>();
    let plan = if let Some(id) = v["routing_plan_id"].as_i64() {
        Some(tx.routing_plan(id, false).await?)
    } else {
        None
    };
    let mut report = summarize(&selected, plan.as_ref())?;
    if let Some(p) = &plan {
        let mut eligible = selected
            .iter()
            .filter(|n| n["ready"] == true)
            .cloned()
            .collect();
        proxy::restrict(&p.spec, &mut eligible);
        report["eligible_count"] = json!(eligible.len());
    }
    let mut picks = BTreeSet::new();
    if let Some(p) = &plan
        && p.spec.proxy_groups.is_some()
        && report["coverage_warning_count"] != 0
    {
        let missing = report["coverage"]
            .as_array()
            .ok_or(DOWN)?
            .iter()
            .filter(|c| c["count"] == 0)
            .collect::<Vec<_>>();
        let eligible = nodes
            .iter()
            .filter(|n| {
                n["ready"] == true && !exclude.contains(&n["id"].as_i64().unwrap_or_default())
            })
            .cloned()
            .collect::<Vec<_>>();
        let layout = proxy::resolve(&p.spec, Some(&eligible))?;
        for row in missing {
            let Some(options) = layout
                .groups
                .iter()
                .find(|g| g["id"] == row["id"])
                .and_then(|g| g["ordered"].as_array())
            else {
                continue;
            };
            let mut candidates = BTreeMap::new();
            for n in &eligible {
                if !options.contains(&json!(format!("{}-{}", string(n, "name")?, n["id"]))) {
                    continue;
                }
                for id in ids(n, "group_ids")? {
                    if !groups.contains(&id) {
                        candidates.entry(id).or_insert_with(|| {
                            nodes
                                .iter()
                                .filter(|x| {
                                    x["group_ids"]
                                        .as_array()
                                        .is_some_and(|list| list.contains(&json!(id)))
                                })
                                .count()
                        });
                    }
                }
            }
            if let Some((id, _)) = candidates
                .into_iter()
                .min_by_key(|(id, len)| (!picks.contains(id), *len))
            {
                picks.insert(id);
            }
        }
    }
    report["suggested_group_ids"] = json!(picks);
    Ok(report)
}
