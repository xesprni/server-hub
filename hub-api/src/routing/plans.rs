use super::*;
use domain::{
    Plan, Source, Spec,
    combine::{self, Batch, Compiled},
    label,
};
use std::collections::BTreeMap;

pub(super) fn manifest(sources: &[Source]) -> V {
    V::Array(
        sources
            .iter()
            .map(|s| json!({"id":s.id,"version":s.active,"revision":s.revision}))
            .collect(),
    )
}
pub(super) async fn resolve_sources(tx: &Tx, a: &Actor, plan: &Plan) -> Result<Vec<Source>> {
    let ids = plan.spec.sources.iter().map(|s| s.id).collect();
    let available = tx
        .selected_sources(ids)
        .await?
        .into_iter()
        .map(|s| (s.id, s))
        .collect();
    resolve(&available, a, plan)
}
pub(super) fn resolve(
    available: &BTreeMap<i64, Source>,
    a: &Actor,
    plan: &Plan,
) -> Result<Vec<Source>> {
    a.group(&plan.group)?;
    let mut out = vec![];
    for selection in &plan.spec.sources {
        let s = available.get(&selection.id).ok_or(MISSING)?.clone();
        ensure(
            !s.draft && s.visible(a) && (s.group == "*" || s.group == plan.group),
            DENY,
        )?;
        ensure(
            s.enabled && !s.active.is_empty() && s.origin.adapter != "publication",
            conflict("source disabled or unavailable"),
        )?;
        out.push(s);
    }
    Ok(out)
}
pub(super) async fn compile(
    hub: &Hub,
    plan: &Plan,
    sources: &[Source],
    query: &str,
) -> Result<Compiled> {
    static COMPOSERS: std::sync::LazyLock<std::sync::Arc<tokio::sync::Semaphore>> =
        std::sync::LazyLock::new(|| std::sync::Arc::new(tokio::sync::Semaphore::new(4)));
    let permit = tokio::time::timeout(
        std::time::Duration::from_secs(5),
        COMPOSERS.clone().acquire_owned(),
    )
    .await
    .map_err(|_| Error(Failure::Busy, "routing busy"))?
    .map_err(|_| DOWN)?;
    ensure(
        plan.spec.distribution.is_some()
            || plan.spec.profile.is_some()
            || !(plan.spec.telemetry
                || plan.spec.template
                || plan.spec.variants
                || plan.spec.policy.is_some()),
        conflict("import template to review"),
    )?;
    if plan.spec.profile.is_some() {
        ensure(
            review::package(&plan.spec, &plan.group)? == plan.spec.import_receipt,
            conflict("import template to review"),
        )?;
    }
    let tx = hub.store.snapshot().await?;
    if plan.spec.distribution.is_some() || plan.spec.module_exceptions.is_some() {
        let inputs = super::publication::inputs(&tx, &plan.spec, sources).await?;
        tx.commit().await?;
        let spec = plan.spec.clone();
        let mut result = tokio::task::spawn_blocking(move || {
            let _permit = permit;
            domain::publication::compile(&spec, inputs)
        })
        .await
        .map_err(|_| DOWN)??;
        review::describe(plan, sources, &mut result)?;
        return Ok(result);
    }
    let mut batches = vec![];
    let mut size = 0;
    let mut supplements = vec![];
    if plan.spec.telemetry {
        supplements.extend(domain::projects::telemetry(&plan.spec)?);
    }
    let mut variants = domain::variants::Inputs::default();
    let required = domain::projects::inputs(&plan.spec)?;
    for (s, selected) in sources.iter().zip(&plan.spec.sources) {
        let info = tx.routing_summary(&s.active).await?;
        if plan.spec.variants {
            if Some(s.id) == plan.spec.project_source {
                if selected
                    .items
                    .iter()
                    .any(|x| x.enabled && plan.spec.profile().inherit.contains(&x.path))
                {
                    variants.groups = tx.group_bodies(&s.active).await?;
                }
            } else if s.origin.adapter == "meta" {
                ensure(variants.meta.replace(s.id).is_none(), BAD)?;
                if plan
                    .spec
                    .definitions
                    .iter()
                    .any(|d| d.enabled && plan.spec.profile().filter.contains(&d.code))
                {
                    let ads = plan.spec.profile().ads.as_str();
                    variants.ads = tx
                        .read_payloads(&s.active, &[ads.into()])
                        .await?
                        .remove(ads)
                        .map(|(payload, _)| payload);
                }
            } else {
                ensure(plan.spec.policy.is_none(), BAD)?;
            }
        }
        if Some(s.id) == plan.spec.project_source {
            ensure(s.origin.adapter == "v2fly", BAD)?;
            let data = tx.read_payloads(&s.active, &required).await?;
            supplements.extend(domain::projects::compile(
                &plan.spec,
                s,
                domain::field(&info, "commit")?,
                &data,
            )?);
        }
        let paths = selected
            .items
            .iter()
            .filter(|x| x.enabled)
            .map(|x| x.path.clone())
            .collect::<Vec<_>>();
        let mut rows = tx.read_payloads(&s.active, &paths).await?;
        for item in selected.items.iter().filter(|x| x.enabled) {
            let (payload, digest) = rows.remove(&item.path).unwrap_or_default();
            size += payload.len();
            ensure(
                size <= 24 * 1024 * 1024,
                Error(Failure::Busy, "selection exceeds byte budget"),
            )?;
            let reason = if digest.is_empty() {
                "missing"
            } else if !item.pin.is_empty() && item.pin != digest {
                "changed"
            } else if payload.is_empty() {
                "empty"
            } else {
                ""
            };
            batches.push(Batch {
                lineage: hash(
                    json!([
                        s.origin.repo.to_lowercase(),
                        s.origin.path,
                        s.origin.adapter
                    ])
                    .to_string(),
                ),
                source: s.id,
                name: s.name.clone(),
                path: item.path.clone(),
                target: item.target.clone(),
                version: s.active.clone(),
                commit: domain::field(&info, "commit")?.to_owned(),
                payload,
                reason: reason.into(),
            });
        }
    }
    tx.commit().await?;
    supplements.extend(batches);
    let batches = supplements;
    let spec = plan.spec.clone();
    let needle = query.to_string();
    let mut compiled = tokio::task::spawn_blocking(move || -> Result<Compiled> {
        let _permit = permit;
        let mut batches = batches;
        let changes = if spec.variants {
            domain::variants::project(&spec, variants, &mut batches)?
        } else {
            json!([])
        };
        let batches = domain::policy::arrange(&spec, batches)?;
        let mut compiled = combine::compile(&spec, batches, &needle)?;
        compiled.report["variants"] = changes;
        Ok(compiled)
    })
    .await
    .map_err(|_| DOWN)??;
    review::describe(plan, sources, &mut compiled)?;
    Ok(compiled)
}

pub(super) async fn list(tx: &Tx, a: &Actor) -> Result<V> {
    let plans = tx.routing_plans(a).await?;
    ensure(
        plans.len() <= 500,
        Error(Failure::Busy, "too many routing plans"),
    )?;
    let active = tx
        .sources(Some(a))
        .await?
        .into_iter()
        .map(|s| (s.id, s))
        .collect::<BTreeMap<_, _>>();
    let roster =
        crate::billing::Roster::load(tx, plans.iter().filter_map(|p| p.spec.group_subscription))
            .await?;
    let mut out = vec![];
    for p in plans {
        let mut row = json!(p);
        let mut conflicts = vec![];
        for sel in &p.spec.sources {
            match active.get(&sel.id) {
                Some(s)
                    if s.enabled
                        && s.origin.adapter != "publication"
                        && (s.group == "*" || s.group == p.group) => {}
                _ => conflicts.push(sel.id),
            }
        }
        row["conflicts"] = json!(conflicts);
        row["health"] = if let Ok(s) = resolve(&active, a, &p) {
            outlets::current(&roster, a, &p, &s, prepare::status(&p, &s)?)?.health
        } else {
            review::blocked(&p)
        };
        outlets::protect_references(&roster, a, &p, &mut row)?;
        out.push(row);
    }
    Ok(V::Array(out))
}
pub(super) fn parse(a: &Actor, v: &V) -> Result<Plan> {
    let group = key(v, "group")?.to_owned();
    a.group(&group)?;
    Ok(Plan {
        reviewer: a.name.clone(),
        id: v["plan_id"]
            .as_i64()
            .or(v["id"].as_i64())
            .unwrap_or_default(),
        revision: v["revision"].as_i64().unwrap_or_default(),
        name: label(string(v, "name")?)?,
        group,
        enabled: v
            .get("enabled")
            .unwrap_or(&V::Bool(true))
            .as_bool()
            .ok_or(BAD)?,
        spec: Spec::parse(&v["spec"])?,
    })
}
pub(super) async fn edit(tx: &Tx, a: &Actor, v: &V, edit: bool) -> Result<V> {
    if edit && v.get("spec").is_none() {
        return activation::disable(tx, a, v).await;
    }
    let mut p = parse(a, v)?;
    ensure(edit || (p.id == 0 && p.revision == 0), BAD)?;
    if edit {
        let prior = tx.routing_plan(num(v, "plan_id")?, true).await?;
        a.group(&prior.group)?;
        ensure(
            prior.group == p.group && prior.spec.client == p.spec.client,
            BAD,
        )?;
        ensure(v["revision"] == prior.revision, CONFLICT)?;
        ensure(
            prior.spec.proxy_groups.is_none() || p.spec.proxy_groups.is_some(),
            conflict("cannot remove group definitions"),
        )?;
        tx.record_version(&json!(prior), "system").await?;
        p.id = prior.id;
        p.revision = prior.revision;
    }
    studio::validate_groups(tx, a, &p).await?;
    if edit {
        domain::inspector::validate(&p.spec)?;
    }
    let sources = resolve_sources(tx, a, &p).await?;
    ensure(v["versions"] == manifest(&sources), CONFLICT)?;
    let outcome = outlets::live(tx, a, &p, &sources, prepare::status(&p, &sources)?).await?;
    outcome.confirm(v)?;
    let health = outcome.health;
    ensure(
        health["state"] != "blocked",
        conflict("unresolved routing conflicts"),
    )?;
    if !edit && !p.spec.accepted.is_empty() {
        let k = CommandKey {
            actor: &a.name,
            op: "draft-review",
            key_hash: hash(&p.spec.accepted),
            body_hash: review::key(&p, &sources),
            grant_hash: hash(&p.group),
        };
        ensure(tx.command(&k).await?.is_none(), CONFLICT)?;
        tx.remember(k, json!({}), i64::MAX).await?;
    }
    let mut saved = tx.save_plan(p).await?;
    if !saved.spec.accepted.is_empty() {
        saved.spec.accepted = outlets::seal(&saved, &sources, &outcome.binding)?;
        tx.reseal_plan(&saved).await?;
    }
    let mut out = json!(saved);
    tx.record_version(&out, &a.name).await?;
    tx.notify_bindings(saved.id).await?;
    out["health"] = health;
    Ok(out)
}
pub(super) async fn remove(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    let p = tx.routing_plan(num(v, "plan_id")?, true).await?;
    a.group(&p.group)?;
    ensure(
        v["confirmed"] == true && v["revision"] == p.revision && v["name"] == p.name,
        CONFLICT,
    )?;
    tx.remove_plan(&p).await?;
    Ok(json!({"id":p.id}))
}
pub(super) async fn eligible(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    let group = key(v, "group")?;
    let id = v
        .get("subscription")
        .map(|_| num(v, "subscription"))
        .transpose()?;
    let list = crate::billing::select(tx, a, group, id).await?;
    let mut result = vec![];
    for s in list {
        let mut item = json!({"id":s.id,"name":s.name,"nodes":s.nodes.len(),"expires":s.expires});
        if id.is_some() {
            item["options"] = json!(domain::proxy::nodes(&s.nodes)?);
        }
        result.push(item);
    }
    Ok(json!(result))
}
