use super::*;
use crate::integration::worker::{Epochs, worker};
use std::collections::HashMap;

pub(super) async fn visible(tx: &Tx, a: &Actor) -> Result<Vec<Host>> {
    a.require("monitor")?;
    ensure(a.scope.is_empty(), DENY)?;
    Ok(tx
        .hosts(a, "")
        .await?
        .into_iter()
        .filter(|h| a.authorize_host(h, "monitor").is_ok())
        .collect())
}
pub(super) async fn readings(hosts: &[Host]) -> Result<HashMap<String, V>> {
    let mut data = HashMap::new();
    for batch in hosts.chunks(100) {
        let epochs = batch
            .iter()
            .map(|h| (h.id.clone(), h.generation))
            .collect::<Epochs>();
        let rows = worker("snapshot", &json!({"epochs":epochs})).await?;
        for r in rows.as_array().ok_or(DOWN)? {
            data.insert(key(r, "id")?.to_owned(), r.clone());
        }
    }
    Ok(data)
}
impl Hub {
    pub(super) async fn overview(&self, tx: Tx, a: &Actor, c: &Command<'_>) -> Result<V> {
        let mut hosts = visible(&tx, a).await?;
        if c.body.get("host").is_some() {
            let host = key(c.body, "host")?;
            hosts.retain(|h| h.id == host);
            ensure(!hosts.is_empty(), DENY)?;
        }
        tx.commit().await?;
        let mut data = readings(&hosts).await?;
        let tx = self.store.begin().await?;
        let current = tx.identify(c.credential, false).await?;
        let permitted = visible(&tx, &current).await?;
        tx.commit().await?;
        let versions = hosts
            .iter()
            .map(|h| (&h.id, h.generation))
            .collect::<HashMap<_, _>>();
        let mut rows = Vec::new();
        for h in permitted {
            if versions.get(&h.id) != Some(&h.generation) {
                continue;
            }
            let mut row = data.remove(&h.id).unwrap_or_else(|| json!({"id":h.id}));
            row["grp"] = json!(h.grp);
            row["os"] = json!(h.os);
            row["asset"] = h.rules["asset"].clone();
            row["probes"] = h.rules["probes"].clone();
            rows.push(row);
        }
        Ok(V::Array(rows))
    }
}
