use super::*;
fn address(v: &V) -> Result<&str> {
    let s = string(v, "address")?;
    ensure(
        s.parse::<std::net::IpAddr>().is_ok()
            || s.len() <= 253
                && s.split('.').all(|p| {
                    !p.is_empty()
                        && p.len() <= 63
                        && p.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                }),
        BAD,
    )?;
    Ok(s)
}

pub(super) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    a.require("nodes")?;
    if op.starts_with("group") {
        return groups::handle(tx, a, op, v).await;
    }
    match op {
        "machine" => {
            let secret = token();
            let grp = if v.get("grp").is_some() {
                let g = key(v, "grp")?;
                a.group(g)?;
                Some(g)
            } else {
                a.require("admin")?;
                None
            };
            let id = tx.machine(hash(&secret), &a.name, grp).await?;
            return Ok(json!({"id":id,"key":secret}));
        }
        "machines" => return tx.machines(a, after_id(v)?).await,
        "revokeMachine" | "rotateMachine" | "revokeNode" | "rotateNode" => {
            let revoked = op.starts_with("revoke");
            let secret = token();
            let id = if op.ends_with("Machine") {
                let id = num(v, "machine_id")?;
                tx.owns_machine(a, id, None, true).await?;
                tx.machine_key(id, hash(&secret), revoked).await?;
                id
            } else {
                tx.serialize("routing:mutations").await?;
                let id = num(v, "node_id")?;
                let n = tx.node(id).await?;
                authorize_node(tx, a, &n).await?;
                let before = tx.subscribed_to(id).await?;
                tx.node_key(id, hash(&secret), revoked).await?;
                tx.notify_node(id, before, true).await?;
                id
            };
            return Ok(if revoked {
                json!({"id":id,"revoked":true})
            } else {
                json!({"id":id,"key":secret})
            });
        }
        "nodes" => {
            let rows = tx
                .nodes(
                    a,
                    now() - setting("NODE_OFFLINE_SECONDS", 180),
                    after_id(v)?,
                    v["unassigned"] == "true" || v["unassigned"] == true,
                )
                .await?;
            return groups::decorate(tx, a, rows).await;
        }
        "nodeGroups" => return Ok(json!(tx.groups_of_nodes(a, after(v)).await?)),
        _ => (),
    }
    tx.serialize("routing:mutations").await?;
    let mut prior = None;
    let mut values = if op == "editNode" {
        let id = num(v, "node_id")?;
        let n = tx.node(id).await?;
        authorize_node(tx, a, &n).await?;
        if let Some(host) = &n.host {
            hosts::check(tx, a, host, "hosts").await?;
        }
        let values = json!({"name":n.name,"address":n.address,"port":n.port,"grp":n.group,"enabled":n.enabled,"machine":n.machine,"host":n.host,"service":n.service,"routes":n.routes});
        prior = Some((id, n));
        values
    } else {
        json!({"enabled":true,"routes":[]})
    };
    values
        .as_object_mut()
        .ok_or(BAD)?
        .extend(v.as_object().ok_or(BAD)?.clone());
    let n = &values;
    let port = num(n, "port")?;
    ensure(
        (1..=65535).contains(&port) && n["routes"].as_array().is_some_and(|l| l.len() <= 64),
        BAD,
    )?;
    ensure(
        n["machine"].is_null() || n["machine"].as_i64().is_some_and(|id| id > 0),
        BAD,
    )?;
    for k in ["host", "service"] {
        ensure(n[k].is_null() || n[k].as_str().is_some_and(id), BAD)?;
    }
    let host = n["host"].as_str();
    let service = n["service"].as_str();
    if let Some(host) = host {
        hosts::check(tx, a, host, "hosts").await?;
        hosts::managed(tx, host, service.ok_or(BAD)?).await?;
    } else {
        ensure(service.is_none(), BAD)?;
    }
    let node = Node {
        name: key(n, "name")?.into(),
        address: address(n)?.into(),
        port: port as i32,
        group: key(n, "grp")?.into(),
        enabled: n["enabled"].as_bool().ok_or(BAD)?,
        machine: n["machine"].as_i64(),
        host: host.map(str::to_owned),
        service: service.map(str::to_owned),
        routes: n["routes"].clone(),
    };
    a.group(&node.group)?;
    if let Some(m) = node.machine {
        tx.owns_machine(a, m, Some(&node.group), false).await?;
    }
    let reset = prior.as_ref().is_none_or(|(_, p)| {
        p.machine != node.machine
            || p.host != node.host
            || p.service != node.service
            || p.port != node.port
            || p.address != node.address
    });
    let secret = prior.is_none().then(token);
    let reassign = prior
        .as_ref()
        .is_none_or(|(_, old)| old.group != node.group);
    let region = groups::region(
        v,
        &node.name,
        prior.as_ref().is_none_or(|(_, old)| old.name != node.name),
    )?;
    let before = match &prior {
        Some((id, _)) => tx.subscribed_to(*id).await?,
        None => Default::default(),
    };
    let metadata = reset
        || reassign
        || prior
            .as_ref()
            .is_some_and(|(_, old)| old.enabled != node.enabled || old.name != node.name);
    let id = tx
        .save_node(
            prior.map(|(id, _)| id),
            node,
            secret.as_ref().map(hash),
            if reset {
                Some(tx.release_floor().await?)
            } else {
                None
            },
        )
        .await?;
    tx.assign_node(id, region, reassign && v.get("add_group_ids").is_none())
        .await?;
    groups::membership(tx, a, id, v).await?;
    tx.notify_node(id, before, metadata).await?;
    Ok(match secret {
        Some(s) => json!({"id":id,"key":s}),
        None => json!({"id":id}),
    })
}
async fn authorize_node(tx: &Tx, a: &Actor, n: &Node) -> Result<()> {
    a.group(&n.group)?;
    if let Some(m) = n.machine {
        tx.owns_machine(a, m, None, false).await?;
    }
    if let Some(h) = &n.host {
        hosts::check(tx, a, h, "hosts").await?;
    }
    Ok(())
}
