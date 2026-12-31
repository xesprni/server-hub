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
                let id = num(v, "node_id")?;
                let n = tx.node(id).await?;
                authorize_node(tx, a, &n).await?;
                tx.node_key(id, hash(&secret), revoked).await?;
                id
            };
            return Ok(if revoked {
                json!({"id":id,"revoked":true})
            } else {
                json!({"id":id,"key":secret})
            });
        }
        "nodes" => {
            return tx
                .nodes(
                    a,
                    now() - setting("NODE_OFFLINE_SECONDS", 180),
                    after_id(v)?,
                )
                .await;
        }
        "nodeGroups" => return Ok(json!(tx.groups_of_nodes(a, after(v)).await?)),
        _ => (),
    }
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
    let id = tx
        .save_node(
            prior.map(|(id, _)| id),
            node,
            secret.as_ref().map(hash),
            reset,
        )
        .await?;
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
fn configs(ns: &[Server]) -> Vec<V> {
    ns.iter()
        .filter(|n| n.enabled)
        .map(|n| json!({"id":n.id,"name":n.name,"type":"shadowsocks"}))
        .collect()
}
fn settings() -> V {
    json!({"push_interval":setting("NODE_PUSH",60),"pull_interval":setting("NODE_PULL",60)})
}
fn config(n: &Server) -> V {
    json!({"node_id":n.id,"protocol":"shadowsocks","cipher":"aes-128-gcm","server_port":n.port,"listen_ip":if n.ready{"0.0.0.0"}else{"127.0.0.1"},"network":"tcp","base_config":settings(),"routes":n.routes})
}
impl Hub {
    pub async fn panel(&self, identity: &NodeIdentity, kind: &str, v: &V) -> Result<V> {
        let tx = self.store.begin().await?;
        let apply = kind == "report" && v["metrics"].get("hub_users").is_some();
        let nodes = tx.servers(identity, apply).await?;
        self.authenticated(&identity.secret)?;
        let ids = nodes.iter().map(|n| n.id).collect::<Vec<_>>();
        let id = ids.first().copied().unwrap_or_default();
        if kind == "nodes" {
            ensure(identity.machine.is_some(), AUTH)?;
        }
        if matches!(kind, "user" | "config" | "report" | "push") {
            ensure(identity.node == Some(id) && nodes.len() == 1, BAD)?;
        }
        let result = match kind {
            "handshake" => {
                let url = std::env::var("NODE_WS").ok();
                json!({"settings":settings(),"websocket":{"enabled":url.is_some(),"ws_url":url}})
            }
            "nodes" => json!({"nodes":configs(&nodes),"base_config":settings()}),
            "alive" | "status" => json!({"ok":true}),
            "config" => config(&nodes[0]),
            "user" => {
                json!({"users":tx.allowed_users(&ids).await?.remove(&id).unwrap_or_default()})
            }
            "report" | "push" => {
                if kind == "report"
                    && let Some(raw) = v["metrics"].get("hub_users")
                {
                    let applied: Vec<i64> = serde_json::from_value(raw.clone()).map_err(|_| BAD)?;
                    ensure(applied.len() <= 5000 && applied.iter().all(|i| *i > 0), BAD)?;
                    let running = v["metrics"]["kernel_status"].as_bool().ok_or(BAD)?;
                    ensure(running || applied.is_empty(), BAD)?;
                    tx.applied(id, applied, running).await?;
                }
                traffic::report(&tx, &nodes[0], v, kind == "push").await?
            }
            _ => return Err(MISSING),
        };
        if apply {
            tx.activate(&ids).await?;
        }
        tx.commit().await?;
        if !apply {
            self.note_contact(&nodes, kind == "user").await;
        }
        Ok(result)
    }
    async fn note_contact(&self, rows: &[Server], synced: bool) {
        let age = setting("NODE_CONTACT_SECONDS", 15)
            .min((setting("NODE_OFFLINE_SECONDS", 180) / 3).max(1));
        if self.store.contact(rows, synced, age).await.is_err() {
            eprintln!("node heartbeat deferred")
        }
    }
    pub async fn authorize_node(&self, identity: &NodeIdentity) -> Result<()> {
        let tx = self.store.begin().await?;
        tx.servers(identity, false).await?;
        self.authenticated(&identity.secret)?;
        tx.commit().await
    }
    pub async fn node_snapshot(
        &self,
        identity: &NodeIdentity,
    ) -> Result<(Vec<V>, Vec<(i64, V, Vec<V>)>)> {
        let tx = self.store.begin().await?;
        let nodes = tx.servers(identity, false).await?;
        self.authenticated(&identity.secret)?;
        let ids = nodes.iter().map(|n| n.id).collect::<Vec<_>>();
        let mut users = tx.allowed_users(&ids).await?;
        tx.commit().await?;
        self.note_contact(&nodes, true).await;
        let data = nodes
            .iter()
            .map(|n| (n.id, config(n), users.remove(&n.id).unwrap_or_default()))
            .collect();
        Ok((configs(&nodes), data))
    }
}
