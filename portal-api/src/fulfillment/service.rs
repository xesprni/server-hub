use super::repository;
use crate::{auth, domain::*, service::Portal};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Access {
    expected: i64,
    mode: String,
    #[serde(default)]
    confirm: bool,
}

// The issuance is public randomness, never itself a bearer capability.
// Separate the two scopes and bind to the service. No recoverable link
// (including an idempotency response) is persisted in the database.
fn capability(root: &[u8], service: Uuid, issuance: Uuid, mode: &str) -> String {
    data_encoding::HEXLOWER.encode(&auth::signature(
        root,
        "delivery",
        &format!("{service}:{issuance}:{mode}"),
    ))
}
pub(super) async fn read(api: &Portal, c: &Client, id: Option<Uuid>, args: V) -> Result<V> {
    let tx = api.tx().await?;
    let mut value = repository::center(
        &tx,
        c,
        if id.is_some() { "usage" } else { "list" },
        args,
        None,
    )
    .await?;
    tx.commit().await?;
    if api.config.downloads.is_none() {
        if let Some(list) = value.as_array_mut() {
            for item in list {
                item["available"] = json!(false);
            }
        } else {
            value["available"] = json!(false);
        }
    }
    Ok(value)
}
pub(super) async fn command(
    api: &Portal,
    c: &Client,
    id: Uuid,
    key: Uuid,
    op: &str,
    v: Access,
) -> Result<V> {
    let origin = api.config.downloads.as_ref().ok_or(Error::Unavailable)?;
    if !matches!(v.mode.as_str(), "nodes" | "smart")
        || v.expected <= 0
        || (op != "reveal" && !v.confirm)
    {
        return Err(Error::Invalid);
    }
    let seed = Uuid::new_v4();
    let digest = |mode| shared::hash(capability(&api.config.key, id, seed, mode));
    let args = json!({"id":id,"expected":v.expected,"mode":v.mode,"confirm":v.confirm,
      "issuance":seed,"plain_hash":digest("nodes"),"route_hash":digest("smart")});
    let tx = api.tx().await?;
    let data = repository::center(&tx, c, op, args, Some(key)).await?;
    let issuance =
        serde_json::from_value(data["issuance"].clone()).map_err(|_| Error::Unavailable)?;
    let path = if v.mode == "nodes" {
        "subscribe"
    } else {
        "routing/download"
    };
    let secret = capability(&api.config.key, id, issuance, &v.mode);
    tx.commit().await?;
    Ok(
        json!({"url":format!("{origin}/{path}/{secret}"),"mode":v.mode,"version":data["version"],"synced":data["synced"]}),
    )
}
