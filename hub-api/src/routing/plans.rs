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
    a.group(&plan.group)?;
    let mut out = vec![];
    for selection in &plan.spec.sources {
        let s = tx.source(selection.id, false).await?;
        ensure(
            !s.draft && s.visible(a) && (s.group == "*" || s.group == plan.group),
            DENY,
        )?;
        ensure(
            s.enabled && !s.active.is_empty(),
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
        plan.spec.profile.is_some()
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
    let mut out = vec![];
    for p in plans {
        let mut row = json!(p);
        let mut conflicts = vec![];
        for sel in &p.spec.sources {
            match active.get(&sel.id) {
                Some(s) if s.enabled && (s.group == "*" || s.group == p.group) => (),
                _ => conflicts.push(sel.id),
            }
        }
        row["conflicts"] = json!(conflicts);
        row["health"] = if let Ok(s) = resolve_sources(tx, a, &p).await {
            prepare::status(&p, &s)?
        } else {
            review::blocked(&p)
        };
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
        p.id = prior.id;
        p.revision = prior.revision;
    }
    let sources = resolve_sources(tx, a, &p).await?;
    ensure(v["versions"] == manifest(&sources), CONFLICT)?;
    let health = prepare::status(&p, &sources)?;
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
        saved.spec.accepted = review::seal(&saved, &sources)?;
        tx.reseal_plan(&saved).await?;
    }
    let mut out = json!(saved);
    out["health"] = health;
    Ok(out)
}
pub(super) async fn eligible(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    let group = key(v, "group")?;
    let id = v
        .get("subscription")
        .map(|_| num(v, "subscription"))
        .transpose()?;
    let list = crate::billing::select(tx, a, group, id).await?;
    Ok(V::Array(
        list.into_iter()
            .map(|s| json!({"id":s.id,"name":s.name,"nodes":s.nodes.len(),"expires":s.expires}))
            .collect(),
    ))
}
async fn preview_checked(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    let plan = if v.get("spec").is_some() {
        parse(a, v)?
    } else {
        tx.routing_plan(num(v, "plan")?, false).await?
    };
    let sources = resolve_sources(tx, a, &plan).await?;
    let data = prepare::preview(&plan, &sources)?;
    let mut result = data.report.clone();
    result["versions"] = manifest(&sources);
    result["revision"] = json!(plan.revision);
    if result["valid"] == true && v["kind"] != "plan" {
        ensure(plan.enabled, CONFLICT)?;
        let fmt = key(v, "format")?;
        if !review::supports(&data.report["health"], fmt) {
            result["valid"] = json!(false);
            result["health"]["state"] = json!("blocked");
            result["errors"] = json!([{"reason":"format not supported for selected rules"}]);
            return Ok(result);
        }
        let doc = service::preview(tx, a, &plan, &data, v).await?;
        if result["health"]["state"] == "limited" {
            result["deliveryProof"] = json!(review::receipt(
                &plan,
                &sources,
                key(v, "kind")?,
                fmt,
                v["subscription"].as_i64()
            )?);
        }
        result["preview"] = json!(doc.body.chars().take(5000).collect::<String>());
        result["format"] = json!(doc.format);
    }
    Ok(result)
}
pub(super) async fn preview(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    match preview_checked(tx, a, v).await {
        Err(e) if (e == DENY || e == MISSING) && v.get("spec").is_none() => Err(DENY),
        Err(e) if e == BAD || e == MISSING || e.0 == Failure::Conflict => Ok(
            json!({"valid":false,"health":{"state":"blocked","blocking":1,"formats":[]},"errors":[{"reason":e.1}],"versions":[]}),
        ),
        other => other,
    }
}
