//! Derived tickets are scoped to one mode and invalidated with the original
//! digest. Neither a bearer URL nor node credentials enter a history record.
use super::*;
use domain::{Link, render::Document};
fn ticket(id: i64, row: &V, plan: Option<i64>) -> Result<String> {
    download::seal(
        "subscription-delivery",
        &json!([id, string(row, "seed")?, plan]).to_string(),
    )
}
pub(super) async fn bind(tx: &Tx, a: &Actor, id: i64, plan: Option<i64>) -> Result<Option<i64>> {
    let row = tx.access_record(id).await?;
    let existing = row["route"].as_i64();
    let revision = if let Some(route) = existing {
        tx.lock_link(route).await?.revision
    } else {
        0
    };
    let Some(plan) = plan else {
        if let Some(route) = existing {
            let mut item = tx.lock_link(route).await?;
            item.enabled = false;
            tx.save_link(item, Some(hash(crate::config::token())))
                .await?;
        }
        return Ok(None);
    };
    a.require("routing")?;
    let p = tx.routing_plan(plan, true).await?;
    ensure(
        p.enabled
            && p.spec.module_exceptions.is_none()
            && (p.spec.proxy_groups.is_none()
                || p.spec.group_subscription == Some(id)
                || outlets::selectable(&p)),
        CONFLICT,
    )?;
    plans::resolve_sources(tx, a, &p).await?;
    let item = Link {
        id: existing.unwrap_or_default(),
        plan,
        revision,
        owner: a.name.clone(),
        name: format!("订阅 #{id} · {}", p.name),
        enabled: true,
        expires: 0,
        kind: "merged".into(),
        subscription: Some(id),
        path: if p.spec.client == "mihomo" {
            "yaml"
        } else {
            "conf"
        }
        .into(),
        digest: String::new(),
    };
    let digest = hash(ticket(id, &row, Some(plan))?);
    Ok(Some(tx.save_link(item, Some(digest)).await?))
}
pub(super) async fn access(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    let id = num(v, "sub_id")?;
    let row = tx.access_record(id).await?;
    let mode = v["mode"].as_str().unwrap_or("nodes_only");
    ensure(matches!(mode, "routing" | "nodes_only"), BAD)?;
    let plan = if mode == "routing" {
        Some(num(&row, "plan")?)
    } else {
        None
    };
    let fmt = v["format"].as_str().unwrap_or("clashmeta");
    ensure(
        matches!(
            fmt,
            "clashmeta"
                | "shadowrocket"
                | "singbox"
                | "surge"
                | "clash"
                | "general"
                | "yaml"
                | "conf"
        ),
        BAD,
    )?;
    let secret = ticket(id, &row, plan)?;
    if op != "deskDelivery" {
        return Ok(json!({"ticket":secret,"mode":mode,"format":fmt,"id":id}));
    }
    let mut result = json!({"mode":mode,"format":fmt,"available":plan.is_none()||row["enabled"]==true,"masked":"••••••••••••••••"});
    if v["reveal"] == "true" {
        a.require("rotate")?;
        let origin = service::origin()?;
        let url = if plan.is_some() {
            ensure(
                row["enabled"] == true && row["digest"] == hash(&secret) && row["path"] == fmt,
                CONFLICT,
            )?;
            format!("{origin}/routing/download/{secret}")
        } else {
            ensure(!matches!(fmt, "yaml" | "conf"), BAD)?;
            format!("{origin}/subscribe/{id}/{secret}?format={fmt}")
        };
        result["link"] = json!(url);
    }
    Ok(result)
}
pub(super) async fn nodes(
    hub: &Hub,
    id: i64,
    provided: &str,
    fmt: &str,
    redact: bool,
) -> Result<Document> {
    use hmac::Mac;
    ensure(shared::digest(provided), MISSING)?;
    hub.authenticated(provided)?;
    let tx = hub.store.snapshot().await?;
    let row = tx.access_record(id).await?;
    tx.commit().await?;
    let seed = string(&row, "seed")?;
    let bytes = (0..64)
        .step_by(2)
        .map(|i| u8::from_str_radix(&provided[i..i + 2], 16).map_err(|_| MISSING))
        .collect::<Result<Vec<_>>>()?;
    download::signer(
        "subscription-delivery",
        &json!([id, seed, V::Null]).to_string(),
    )?
    .verify_slice(&bytes)
    .map_err(|_| MISSING)?;
    let mut record = hub.download(seed.into(), None).await?;
    if redact {
        record.credential = "REDACTED".into();
        for n in &mut record.nodes {
            n["address"] = json!("redacted.invalid");
            n["port"] = json!(1);
        }
    }
    let body = crate::billing::format_nodes(
        fmt,
        &record.nodes,
        &record.credential,
        record.up.saturating_add(record.down),
        record.quota,
    )?;
    Ok(Document {
        body,
        format: fmt.into(),
        node_count: record.nodes.len(),
        rule_count: 0,
    })
}
async fn document(hub: &Hub, r: &V, redact: bool) -> Result<Document> {
    let secret = string(r, "ticket")?;
    if r["mode"] == "nodes_only" {
        return nodes(hub, num(r, "id")?, secret, string(r, "format")?, redact).await;
    }
    let digest = hash(secret);
    if !redact {
        return hub.routing_download(&digest).await;
    }
    let tx = hub.store.snapshot().await?;
    let link = tx.lookup_link(&digest).await?;
    download::resolve(hub, tx, link, None, true).await
}
pub(super) async fn probe(hub: &Hub, op: &str, _: &V, r: V) -> Result<V> {
    let preview = op == "deskPreview";
    let started = std::time::Instant::now();
    let mut result = match document(hub, &r, preview).await {
        Ok(d) => {
            let mut row = json!({"status":200,"bytes":d.body.len(),"format":d.format,"node_count":d.node_count,"rule_count":d.rule_count});
            if preview {
                row["preview"] = json!(d.body.chars().take(50000).collect::<String>())
            }
            row
        }
        Err(e) => {
            json!({"node_count":0,"rule_count":0,"status":if matches!(e.0,Failure::Busy|Failure::Unavailable){503}else{404}})
        }
    };
    result["elapsed_ms"] = json!(started.elapsed().as_millis());
    Ok(result)
}
