use super::*;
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
    pub(super) async fn panel(&self, identity: &NodeIdentity, kind: &str, v: &V) -> Result<V> {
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
                    let mut proofs = json!({});
                    if running && let Some(map) = v["metrics"]["hub_proofs"].as_object() {
                        ensure(map.len() <= 5000, BAD)?;
                        for user in &applied {
                            let k = user.to_string();
                            if let Some(value) = map.get(&k) {
                                ensure(value.as_str().is_some_and(shared::digest), BAD)?;
                                proofs[k] = value.clone();
                            }
                        }
                    }
                    tx.applied(id, applied, running, proofs).await?;
                }
                report(&tx, &nodes[0], v, kind == "push").await?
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
    pub(super) async fn authorize_node(&self, identity: &NodeIdentity) -> Result<()> {
        let tx = self.store.begin().await?;
        tx.servers(identity, false).await?;
        self.authenticated(&identity.secret)?;
        tx.commit().await
    }
    pub(super) async fn node_snapshot(
        &self,
        identity: &NodeIdentity,
    ) -> Result<(Vec<V>, Vec<(i64, V, Vec<V>, bool)>)> {
        let tx = self.store.begin().await?;
        let nodes = tx.servers(identity, false).await?;
        self.authenticated(&identity.secret)?;
        let ids = nodes.iter().map(|n| n.id).collect::<Vec<_>>();
        let mut users = tx.allowed_users(&ids).await?;
        tx.commit().await?;
        self.note_contact(&nodes, true).await;
        let data = nodes
            .iter()
            .map(|n| {
                (
                    n.id,
                    config(n),
                    users.remove(&n.id).unwrap_or_default(),
                    n.synced == 0,
                )
            })
            .collect();
        Ok((configs(&nodes), data))
    }
}
