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
        ensure(a.unrestricted(), DENY)?;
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
        a.unrestricted() || p.spec.group_subscription.is_none(),
        DENY,
    )?;
    ensure(
        p.group == current.group && p.spec.client == current.spec.client,
        BAD,
    )?;
    validate_groups(tx, a, &p).await?;
    Ok(p)
}
pub(super) async fn nodes(tx: &Tx, a: &Actor, p: &Plan) -> Result<Option<Vec<V>>> {
    let mut nodes = if let Some(subscription) = p.spec.group_subscription {
        a.require("subscriptions")?;
        crate::billing::Roster::load(tx, [subscription])
            .await?
            .one(a, &p.group, Some(subscription))?
            .nodes
    } else if a.can("nodes") {
        tx.studio_inventory(a)
            .await?
            .into_iter()
            .filter(|n| n["ready"] == true)
            // Do not invalidate a simulation because an unrelated heartbeat arrived.
            .map(|n|json!({"id":n["id"],"name":n["name"],"region_code":n["region_code"],"group_ids":n["group_ids"]}))
            .collect()
    } else {
        return Ok(None);
    };
    proxy::restrict(&p.spec, &mut nodes);
    Ok(Some(nodes))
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
        validate_groups(tx, a, &current).await?;
        if !draft.is_null() {
            let saved = plans::parse(a, &draft["body"])?;
            ensure(saved.group == current.group, DENY)?;
            validate_groups(tx, a, &saved).await?;
        }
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
        validation::revision(v, &current, &draft)?;
    }
    let p = candidate(tx, a, op, v).await?;
    let sources = plans::resolve_sources(tx, a, &p).await?;
    if op == "routingDraft" {
        ensure(v.get("spec").is_some(), BAD)?;
        validation::verify(tx, a, op, v, &p, &sources).await?;
        if v["undoToPublished"] == true {
            tx.clear_draft(id).await?;
            return Ok(V::Null);
        }
        let mut body = json!(p);
        // Retain only the exact prior legacy draft's identity for Undo.
        // Plan serialization strips any client-supplied marker.
        if v["policyChange"] == true
            && !draft.is_null()
            && draft["body"]["spec"]["proxyGroups"].is_null()
            && p.spec.proxy_groups.is_some()
        {
            body["legacySnapshot"] = json!(hash(draft["body"].to_string()));
        }
        tx.store_draft(id, body, &a.name).await?;
        return tx.draft_record(id).await;
    }
    if write {
        ensure(
            op != "routingPublish" || json!(p) != json!(current),
            conflict("no draft changes"),
        )?;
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
        return plans::edit(tx, a, &body, op).await;
    }
    if op == "routingSimulate" {
        let nodes = nodes(tx, a, &p).await?.unwrap_or_default();
        let outcome = outlets::live(tx, a, &p, &sources, prepare::status(&p, &sources)?).await?;
        ensure(
            matches!(outcome.health["state"].as_str(), Some("ready" | "limited")),
            conflict("synchronize sources first"),
        )?;
        return prepare::simulation(&p, &sources, &nodes);
    }
    let checked = validation::verify(tx, a, op, v, &p, &sources).await?;
    let graph = checked.graph;
    let mut nodes = checked.nodes;
    let conflicts = inspector::conflicts(&p.spec, graph.as_ref());
    let mut resolution = json!(&graph);
    if graph.is_some() {
        resolution["matchedMembers"] = checked.matches;
    }
    // A legacy policy awaiting import can still repair draft references.
    // Only the full compiler can grant a preview, simulation or publication.
    if validation::graph_only(op, v, &p) {
        return Ok(
            json!({"changes":inspector::changes(&current,&p),"conflicts":conflicts,
         "previous_conflicts":inspector::conflicts(&current.spec,None).len(),
         "versions":plans::manifest(&sources),"health":review::blocked(&p),"client":p.spec.client,
         "resolution":resolution,"policyError":checked.issue,"policyStamp":checked.stamp}),
        );
    }
    let data = prepare::preview(&p, &sources)?;
    let live = outlets::live(tx, a, &p, &sources, data.report["health"].clone()).await?;
    let supported = live.health["state"] != "blocked"
        && live.health["state"] != "pending"
        && live.health["state"] != "restricted";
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
 "health":live.health,"preview":preview,"client":p.spec.client,"groupProof":live.proof,"resolution":resolution,"policyError":checked.issue,"policyStamp":checked.stamp,
 "sets":data.report["policy"]["sets"],"effective":data.report["effective"]}),
    )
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
