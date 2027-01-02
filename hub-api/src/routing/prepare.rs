//! Compile outside the command transaction. This cache holds health only.
//! The separate delivery cache rechecks authorization on every request.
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
    pub(super) validation: std::cell::Cell<Option<validation::Checked>>,
    pub graphs: BTreeMap<String, outlets::Snapshot>,
    pub preview: Option<(String, Result<Compiled>)>,
    pub summaries: BTreeMap<String, V>,
    pub(super) simulation: Option<(String, String, Result<V>)>,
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
pub fn simulation(p: &Plan, s: &[Source], nodes: &[V]) -> Result<V> {
    let key = review::key(p, s);
    let stamp = outlets::stamp(Some(nodes));
    WORK.with(|stage| match &stage.simulation {
        Some((k, binding, hit)) if *k == key && *binding == stamp => hit.clone(),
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
        "routingDraft" | "routingDiff" | "routingSimulate" | "routingPublish"
        | "routingRollback" => Ok(vec![studio::candidate(tx, a, cmd.operation, v).await?]),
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
            Ok(vec![if cmd.operation == "routingPreview" {
                outlets::requested(p, v)
            } else {
                p
            }])
        }
        "routingPreview" | "routingIssue" => Ok(vec![outlets::requested(
            tx.routing_plan(num(v, "plan")?, false).await?,
            v,
        )]),
        "routingRotate" | "routingToggle" => {
            a.require("routing")?;
            let l = tx.link_for_review(num(v, "link_id")?).await?;
            ensure(a.unrestricted() || l.owner == a.name, DENY)?;
            if cmd.operation == "routingToggle" && v["enabled"] == false {
                return Ok(vec![]);
            }
            Ok(vec![outlets::for_link(
                tx.routing_plan(l.plan, false).await?,
                l.subscription,
            )])
        }
        _ => Ok(vec![]),
    }
}
pub async fn stage(hub: &Hub, cmd: &Command<'_>) -> Result<Stage> {
    if !matches!(
        cmd.operation,
        "routingPlans"
            | "routingDraft"
            | "routingDiff"
            | "routingSimulate"
            | "routingPublish"
            | "routingRollback"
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
    let mut plans = inputs(&tx, &a, cmd).await?;
    let input = if matches!(
        cmd.operation,
        "routingDraft" | "routingDiff" | "routingEdit"
    ) && let Some(p) = plans.first()
    {
        let s = plans::resolve_sources(&tx, &a, p).await?;
        Some(validation::capture(&tx, &a, cmd.operation, cmd.body, p, &s).await?)
    } else {
        None
    };
    if cmd.operation == "routingDraft"
        || plans
            .first()
            .is_some_and(|p| validation::graph_only(cmd.operation, cmd.body, p))
    {
        plans.clear();
    }
    let mut pending = vec![];
    let roster =
        crate::billing::Roster::load(&tx, plans.iter().filter_map(|p| p.spec.group_subscription))
            .await?;
    let ids = plans
        .iter()
        .flat_map(|p| p.spec.sources.iter().map(|s| s.id))
        .collect::<std::collections::BTreeSet<_>>();
    let sources = tx
        .selected_sources(ids.into_iter().collect())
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
                        s.enabled
                            && !s.draft
                            && s.visible(&a)
                            && !s.active.is_empty()
                            && s.origin.adapter != "publication"
                            && (s.group == "*" || s.group == p.group)
                    })
                    .cloned()
            })
            .collect::<Option<Vec<_>>>()
        else {
            continue;
        };
        let inventory = if p.spec.proxy_groups.is_some() {
            outlets::members(&roster, &a, &p)?
        } else {
            None
        };
        pending.push((p, s, inventory));
    }
    let simulation = if cmd.operation == "routingSimulate" {
        let (plan, _, _) = pending.first().ok_or(CONFLICT)?;
        Some((
            plan.spec.clone(),
            studio::nodes(&tx, &a, plan).await?.unwrap_or_default(),
            string(cmd.body, "target")?.to_owned(),
        ))
    } else {
        None
    };
    tx.commit().await?;
    let mut stage = Stage::default();
    if let Some(snapshot) = input {
        let checked = snapshot.compute().await?;
        stage.validation.set(Some(checked));
    }
    use futures_util::{StreamExt, stream};
    let preview = matches!(
        cmd.operation,
        "routingPreview" | "routingDiff" | "routingSimulate"
    );
    let q = cmd.body["q"].as_str().unwrap_or_default();
    // Each compiler has its own short snapshot. Bound both the number of
    // outstanding futures and the lifetime of completed diagnostics.
    let mut jobs = stream::iter(pending)
        .map(|(p, s, inventory)| async move {
            let key = review::key(&p, &s);
            let graph = if p.spec.proxy_groups.is_some() {
                let spec = p.spec.clone();
                Some(
                    tokio::task::spawn_blocking(move || {
                        let pool = inventory.as_deref();
                        let binding = outlets::stamp(pool);
                        domain::proxy::resolve(&spec, pool)
                            .map(|layout| (binding, std::sync::Arc::new(layout)))
                    })
                    .await
                    .map_err(|_| DOWN)??,
                )
            } else {
                None
            };
            if preview {
                return Ok::<_, Error>((
                    key,
                    graph,
                    None,
                    Some(plans::compile(hub, &p, &s, q).await),
                ));
            }
            let summary = if let Some(found) = cached(&key) {
                found
            } else {
                match plans::compile(hub, &p, &s, q).await {
                    Ok(c) => {
                        let health = c.report["health"].clone();
                        remember(&p, &s, &health);
                        health
                    }
                    Err(e) if e == BAD || e == MISSING || e.0 == Failure::Conflict => {
                        review::blocked(&p)
                    }
                    Err(e) => return Err(e),
                }
            };
            Ok((key, graph, Some(summary), None))
        })
        .buffer_unordered(3);
    while let Some(done) = jobs.next().await {
        let (key, graph, summary, result) = done?;
        if let Some(g) = graph {
            stage.graphs.insert(key.clone(), g);
        }
        if let Some(h) = summary {
            stage.summaries.insert(key.clone(), h);
        }
        if let Some(r) = result {
            stage.preview = Some((key, r));
        }
    }
    if let Some((spec, pool, target)) = simulation {
        let (key, compiled) = stage.preview.take().ok_or(CONFLICT)?;
        let data = compiled?;
        let stamp = outlets::stamp(Some(&pool));
        stage
            .summaries
            .insert(key.clone(), data.report["health"].clone());
        // Both the inventory snapshot and the compiler's connection have
        // closed. Only a small result and its input stamps enter the command.
        let hit = tokio::task::spawn_blocking(move || {
            let graph = if spec.proxy_groups.is_some() {
                ensure(!pool.is_empty(), conflict("no eligible nodes"))?;
                let g = domain::proxy::resolve(&spec, Some(&pool))?;
                ensure(g.valid(), conflict("check outlet coverage"))?;
                Some(g)
            } else {
                None
            };
            domain::inspector::simulate(&spec, &data, graph.as_ref(), &target)
        })
        .await
        .map_err(|_| DOWN)?;
        stage.simulation = Some((key, stamp, hit))
    }
    Ok(stage)
}
