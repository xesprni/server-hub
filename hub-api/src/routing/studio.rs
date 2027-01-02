use super::*;
use domain::{Plan, inspector, proxy};
use std::collections::BTreeSet;

pub(super) async fn validate_groups(tx: &Tx, a: &Actor, p: &Plan) -> Result<()> {
    let mut ids = p
        .spec
        .node_group_ids
        .iter()
        .copied()
        .collect::<BTreeSet<_>>();
    for g in p.spec.proxy_groups.iter().flatten() {
        for member in &g.members {
            if let proxy::Member::NodeGroup { group_id } = member {
                ids.insert(*group_id);
            }
        }
    }
    if !ids.is_empty() {
        a.require("admin")?;
        tx.exists_groups(ids.into_iter().collect()).await?;
    }
    Ok(())
}
pub(super) async fn candidate(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<Plan> {
    a.require("routing")?;
    let id = num(v, "plan_id")?;
    let current = tx.routing_plan(id, false).await?;
    a.group(&current.group)?;
    if current.spec.group_subscription.is_some() {
        a.require("subscriptions")?;
    }
    let mut body = if op == "routingRollback" || v.get("version").is_some() {
        tx.version_record(id, num(v, "version")?).await?
    } else if v.get("spec").is_some() && op != "routingPublish" {
        v.clone()
    } else {
        let saved = tx.draft_record(id).await?;
        if saved.is_null() {
            ensure(op != "routingPublish", CONFLICT)?;
            json!(current)
        } else {
            ensure(saved["body"]["revision"] == current.revision, CONFLICT)?;
            saved["body"].clone()
        }
    };
    body["plan_id"] = json!(id);
    body["revision"] = json!(current.revision);
    let p = plans::parse(a, &body)?;
    ensure(
        p.group == current.group && p.spec.client == current.spec.client,
        BAD,
    )?;
    validate_groups(tx, a, &p).await?;
    Ok(p)
}
pub(super) async fn run(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    a.require("routing")?;
    let write = matches!(op, "routingPublish" | "routingDraft" | "routingRollback");
    if write {
        tx.serialize("routing:mutations").await?;
    }
    let id = num(v, "plan_id")?;
    let current = tx.routing_plan(id, write).await?;
    a.group(&current.group)?;
    let draft = tx.draft_record(id).await?;
    if !a.unrestricted() {
        ensure(
            current.spec.group_subscription.is_none()
                && draft["body"]["spec"]["groupSubscription"].is_null(),
            DENY,
        )?;
    }
    if op == "routingHistory" {
        let mut items = tx.plan_timeline(id).await?;
        if !items.iter().any(|r| r["revision"] == current.revision) {
            items.insert(
                0,
                json!({"revision":current.revision,"name":current.name,"editor":"system"}),
            );
        }
        return Ok(json!({"versions":items,"draft":draft}));
    }
    if write {
        ensure(
            v["revision"] == current.revision
                && v["draft_revision"].as_i64().unwrap_or(0)
                    == draft["revision"].as_i64().unwrap_or(0),
            CONFLICT,
        )?;
    }
    let p = candidate(tx, a, op, v).await?;
    if !a.unrestricted() {
        ensure(p.spec.group_subscription.is_none(), DENY)?;
    }
    let sources = plans::resolve_sources(tx, a, &p).await?;
    if op == "routingDraft" {
        ensure(v.get("spec").is_some(), BAD)?;
        tx.store_draft(id, json!(p), &a.name).await?;
        return tx.draft_record(id).await;
    }
    if write {
        let health = prepare::status(&p, &sources)?;
        ensure(
            matches!(health["state"].as_str(), Some("ready" | "limited"))
                && inspector::conflicts(&p.spec, None).is_empty(),
            conflict("check conflicts and synchronize sources before release"),
        )?;
        let mut body = json!(p);
        body["plan_id"] = json!(id);
        body["versions"] = v["versions"].clone();
        body["groupProof"] = v["groupProof"].clone();
        ensure(
            v["confirmed"] == true && v["digest"] == review::key(&p, &sources),
            CONFLICT,
        )?;
        return plans::edit(tx, a, &body, true).await;
    }
    let data = prepare::preview(&p, &sources)?;
    let mut nodes = if let Some(subscription) = p.spec.group_subscription {
        service::selection(tx, a, &p.group, Some(subscription))
            .await?
            .nodes
    } else if a.can("nodes") {
        tx.studio_inventory(a)
            .await?
            .into_iter()
            .filter(|n| n["grp"] == p.group && n["ready"] == true)
            .collect()
    } else {
        vec![]
    };
    proxy::restrict(&p.spec, &mut nodes);
    let graph = if p.spec.proxy_groups.is_some() {
        Some(proxy::resolve(
            &p.spec,
            (!nodes.is_empty()).then_some(nodes.as_slice()),
        )?)
    } else {
        None
    };
    let conflicts = inspector::conflicts(&p.spec, graph.as_ref());
    let live = outlets::live(tx, a, &p, &sources, data.report["health"].clone()).await?;
    let supported = live.health["state"] != "blocked"
        && live.health["state"] != "pending"
        && live.health["state"] != "restricted";
    if op == "routingSimulate" {
        ensure(
            graph.as_ref().is_none_or(|g| g.valid()),
            conflict("check outlet coverage"),
        )?;
        ensure(supported, conflict("synchronize sources first"))?;
        return inspector::simulate(&p.spec, &data, graph.as_ref(), string(v, "target")?);
    }
    let preview = if supported
        && !nodes.is_empty()
        && graph.as_ref().is_none_or(|g| g.valid())
        && p.spec.module_exceptions.is_none()
    {
        for node in &mut nodes {
            node["address"] = json!("redacted.invalid");
            node["port"] = json!(1);
        }
        let urls = (0..data.resources().len())
            .map(|i| format!("https://redacted.invalid/provider/set-{i}"))
            .collect::<Vec<_>>();
        Some(
            domain::render::merged(&p.spec, &data, &nodes, "REDACTED", &urls, graph.as_ref())?.body,
        )
    } else {
        None
    };
    Ok(
        json!({"changes":inspector::changes(&current,&p),"conflicts":conflicts,
 "previous_conflicts":inspector::conflicts(&current.spec,None).len(),"versions":plans::manifest(&sources),"digest":review::key(&p,&sources),
 "health":live.health,"preview":preview,"client":p.spec.client,"groupProof":live.proof,"resolution":graph,
 "sets":data.report["policy"]["sets"],"effective":data.report["effective"]}),
    )
}
