//! Source and plan changes share the mutation lock. Reject an update if
//! an individual referenced input disappears, even in a non-empty tree.
use super::*;
use domain::{Origin, Snapshot, Source, publication::Extra};
use std::collections::BTreeSet;

pub(super) const EMPTY: Error = Error(Failure::Conflict, "empty_bound_input");

async fn required(tx: &Tx, id: i64) -> Result<BTreeSet<String>> {
    let mut paths = BTreeSet::new();
    for spec in tx.using_source(id).await? {
        let distribution = spec.distribution.as_ref();
        for item in spec
            .sources
            .iter()
            .filter(|s| s.id == id)
            .flat_map(|s| &s.items)
            .filter(|i| i.enabled)
        {
            let path = if distribution.is_some_and(|d| d.dns.contains(&item.path)) {
                item.path.strip_prefix("dns/").ok_or(BAD)?
            } else {
                &item.path
            };
            paths.insert(path.to_owned());
        }
        if let Some(d) = distribution {
            for x in d.extra.values().chain(d.combine.values().flatten()) {
                if x.uses(id) || matches!(x,Extra::Legacy(p) if p.starts_with("local/")) {
                    paths.insert(x.path().into());
                }
            }
        }
        if spec.project_source == Some(id) {
            paths.extend(domain::projects::inputs(&spec)?);
        }
    }
    Ok(paths)
}

pub(super) async fn check(tx: &Tx, source: &Source, snapshot: &Snapshot) -> Result<()> {
    if !source.draft && source.origin.adapter == "v2fly" {
        for path in required(tx, source.id).await? {
            ensure(
                snapshot
                    .files
                    .get(&path)
                    .is_some_and(|v| v.entries > 0 && !v.payload.trim().is_empty()),
                EMPTY,
            )?;
        }
    }
    Ok(())
}

pub(super) async fn stored(tx: &Tx, id: i64, origin: &Origin, version: &str) -> Result<()> {
    if origin.adapter == "v2fly" {
        let required = required(tx, id).await?;
        if !required.is_empty() {
            ensure(
                required.is_subset(&tx.populated_paths(version).await?),
                EMPTY,
            )?;
        }
    }
    Ok(())
}
pub(super) async fn disable(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    ensure(
        v["enabled"] == false
            && v.as_object().is_some_and(|m| {
                m.keys()
                    .all(|k| matches!(k.as_str(), "plan_id" | "revision" | "enabled"))
            }),
        BAD,
    )?;
    let p = tx.routing_plan(num(v, "plan_id")?, true).await?;
    a.group(&p.group)?;
    ensure(p.enabled && v["revision"] == p.revision, CONFLICT)?;
    tx.record_version(&json!(p), "system").await?;
    tx.deactivate_plan(&p).await?;
    tx.record_version(&json!(tx.routing_plan(p.id, false).await?), &a.name)
        .await?;
    tx.notify_bindings(p.id).await?;
    Ok(json!({"id":p.id,"revision":p.revision+1,"enabled":false}))
}
