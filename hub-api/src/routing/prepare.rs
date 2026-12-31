//! Compile outside the command transaction. Never cache accounts, issuers,
//! subscriptions, node eligibility, links, provider bodies or credentials.
use super::*;
use crate::repository::Credentials;
use domain::{Plan, Source, combine::Compiled};
use std::{
    collections::BTreeMap,
    sync::{LazyLock, Mutex},
};
static CACHE: LazyLock<Mutex<BTreeMap<String, V>>> = LazyLock::new(Default::default);
#[derive(Default)]
pub struct Stage {
    pub failure: Option<Error>,
    pub graphs: BTreeMap<String, outlets::Snapshot>,
    pub preview: Option<(String, Result<Compiled>)>,
    pub summaries: BTreeMap<String, V>,
}
tokio::task_local! {pub static WORK: Stage;}
pub fn graph(key: &str) -> Result<outlets::Snapshot> {
    WORK.with(|w| w.graphs.get(key).cloned()).ok_or(CONFLICT)
}
pub fn status(plan: &Plan, sources: &[Source]) -> Result<V> {
    let key = review::key(plan, sources);
    WORK.with(|w| w.summaries.get(&key).cloned())
        .ok_or(CONFLICT)
}
pub fn preview(plan: &Plan, sources: &[Source]) -> Result<Compiled> {
    let key = review::key(plan, sources);
    WORK.with(|w| match &w.preview {
        Some((k, v)) if k == &key => v.clone(),
        _ => Err(CONFLICT),
    })
}
fn cached(key: &str) -> Option<V> {
    CACHE.lock().ok()?.get(key).cloned()
}
pub fn remember(plan: &Plan, s: &[Source], health: &V) {
    if plan.id == 0 {
        return;
    }
    if let Ok(mut map) = CACHE.lock() {
        if map.len() >= 2048 {
            map.clear();
        }
        map.insert(review::key(plan, s), health.clone());
    }
}
async fn inputs(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<Vec<Plan>> {
    let v = cmd.body;
    match cmd.operation {
        "routingPlans" => tx.routing_plans(a).await,
        "routingLinks" => {
            let ids = tx
                .routing_links(a)
                .await?
                .into_iter()
                .map(|l| l.plan)
                .collect::<Vec<_>>();
            tx.referenced_plans(&ids).await
        }
        "sourceImpact" | "sourceEdit" | "sourceDelete" | "sourceRollback" => {
            let s = sources::get(tx, a, v).await?;
            ensure(s.writable(a), DENY)?;
            let affected = tx.source_impact(s.id, a).await?;
            let ids = affected["links"]
                .as_array()
                .ok_or(DOWN)?
                .iter()
                .filter_map(|l| l["plan"].as_i64())
                .collect::<Vec<_>>();
            tx.referenced_plans(&ids).await
        }
        "routingCreate" | "routingEdit" | "routingPreview" if v.get("spec").is_some() => {
            if cmd.operation != "routingPreview" {
                a.require("routing")?;
            }
            let p = plans::parse(a, v)?;
            Ok(vec![p])
        }
        "routingPreview" | "routingIssue" => {
            Ok(vec![tx.routing_plan(num(v, "plan")?, false).await?])
        }
        "routingRotate" | "routingToggle" => {
            a.require("routing")?;
            let l = tx.link_for_review(num(v, "link_id")?).await?;
            ensure(a.unrestricted() || l.owner == a.name, DENY)?;
            if cmd.operation == "routingToggle" && v["enabled"] == false {
                return Ok(vec![]);
            }
            Ok(vec![tx.routing_plan(l.plan, false).await?])
        }
        _ => Ok(vec![]),
    }
}
pub async fn stage(hub: &Hub, cmd: &Command<'_>) -> Result<Stage> {
    if !matches!(
        cmd.operation,
        "routingPlans"
            | "routingLinks"
            | "sourceImpact"
            | "sourceEdit"
            | "sourceDelete"
            | "sourceRollback"
            | "routingCreate"
            | "routingEdit"
            | "routingPreview"
            | "routingIssue"
            | "routingRotate"
            | "routingToggle"
    ) {
        return Ok(Stage::default());
    }
    let tx = hub.store.snapshot().await?;
    let a = tx.identify(cmd.credential, false).await?;
    ensure(
        a.scope.is_empty()
            && (a.can("routing") || a.can("routing-read") || a.can("routing-sources")),
        DENY,
    )?;
    hub.authenticated(cmd.credential)?;
    let plans = inputs(&tx, &a, cmd).await?;
    let mut pending = vec![];
    let sources = tx
        .sources(Some(&a))
        .await?
        .into_iter()
        .map(|s| (s.id, s))
        .collect::<BTreeMap<_, _>>();
    for p in plans {
        if a.group(&p.group).is_err() {
            continue;
        }
        let Some(s) = p
            .spec
            .sources
            .iter()
            .map(|b| {
                sources
                    .get(&b.id)
                    .filter(|s| {
                        s.enabled && !s.active.is_empty() && (s.group == "*" || s.group == p.group)
                    })
                    .cloned()
            })
            .collect::<Option<Vec<_>>>()
        else {
            continue;
        };
        let inventory = if p.spec.proxy_groups.is_some() {
            outlets::pool(&tx, &a, &p).await?
        } else {
            None
        };
        pending.push((p, s, inventory));
    }
    tx.commit().await?;
    let mut stage = Stage::default();
    for (p, s, inventory) in pending {
        let key = review::key(&p, &s);
        if p.spec.proxy_groups.is_some() {
            let spec = p.spec.clone();
            let stage_key = key.clone();
            let snapshot = tokio::task::spawn_blocking(move || {
                let pool = inventory.as_deref();
                let binding = outlets::stamp(pool);
                domain::proxy::resolve(&spec, pool)
                    .map(|layout| (binding, std::sync::Arc::new(layout)))
            })
            .await
            .map_err(|_| DOWN)??;
            stage.graphs.insert(stage_key, snapshot);
        }
        let preview = cmd.operation == "routingPreview";
        if !preview
            && p.id > 0
            && let Some(summary) = cached(&key)
        {
            stage.summaries.insert(key, summary);
            continue;
        }
        let q = cmd.body["q"].as_str().unwrap_or_default();
        let result = plans::compile(hub, &p, &s, q).await;
        if preview {
            stage.preview = Some((key, result));
            break;
        }
        let summary = match result {
            Ok(c) => {
                let summary = c.report["health"].clone();
                remember(&p, &s, &summary);
                summary
            }
            Err(e) if e == BAD || e == MISSING || e.0 == Failure::Conflict => review::blocked(&p),
            Err(e) => return Err(e),
        };
        stage.summaries.insert(key, summary);
    }
    Ok(stage)
}
