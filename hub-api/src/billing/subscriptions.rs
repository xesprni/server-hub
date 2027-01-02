use super::*;
pub(crate) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    a.require(match op {
        "reset" => "reset",
        "rotate" | "credential" => "rotate",
        _ => "subscriptions",
    })?;
    match op {
        "subscriptions" | "sub" => {
            let list = tx
                .subscriptions(
                    v["sub_id"].as_i64(),
                    now() - setting("NODE_OFFLINE_SECONDS", 180),
                    a.can("traffic"),
                    before(v),
                )
                .await?;
            if op == "sub" {
                ensure(!list[0].is_null(), MISSING)?;
                Ok(list[0].clone())
            } else {
                Ok(list)
            }
        }
        "subscription" | "editSub" => save(tx, v, op == "editSub").await,
        "rotate" => {
            tx.serialize("routing:mutations").await?;
            let secret = token();
            tx.link(num(v, "sub_id")?, hash(&secret)).await?;
            Ok(json!({"link":format!("/subscribe/{secret}")}))
        }
        "credential" => {
            tx.credential(num(v, "sub_id")?, uuid::Uuid::new_v4().to_string())
                .await?;
            Ok(json!({"ok":true,"sync":"pending"}))
        }
        "reset" => {
            tx.reset_usage(num(v, "sub_id")?, &a.name).await?;
            Ok(json!({"ok":true}))
        }
        _ => Err(MISSING),
    }
}
async fn save(tx: &Tx, v: &V, edit: bool) -> Result<V> {
    tx.serialize("routing:mutations").await?;
    let id = if edit { Some(num(v, "sub_id")?) } else { None };
    let prior = if let Some(id) = id {
        Some(tx.subscription(id).await?)
    } else {
        None
    };
    let s = Subscription::parse(v, prior)?;
    ensure(tx.known_nodes(&s.nodes).await?, BAD)?;
    let secret = (!edit).then(token);
    let credentials = secret
        .as_ref()
        .map(|k| (hash(k), uuid::Uuid::new_v4().to_string()));
    let id = tx.save_subscription(id, s, credentials).await?;
    Ok(match secret {
        Some(k) => json!({"id":id,"link":format!("/subscribe/{k}")}),
        None => json!({"id":id}),
    })
}
impl Hub {
    pub(crate) async fn download(&self, digest: String, group: Option<&str>) -> Result<SubConfig> {
        self.store.download(digest, group).await
    }
}
