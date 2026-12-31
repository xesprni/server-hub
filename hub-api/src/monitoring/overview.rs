use super::*;
use crate::monitoring::integration::worker::{Epochs, worker};
use std::collections::HashMap;

pub(crate) async fn visible(tx: &Tx, a: &Actor) -> Result<Vec<Host>> {
    a.require("monitor")?;
    ensure(a.scope.is_empty(), DENY)?;
    Ok(tx
        .hosts(a, "")
        .await?
        .into_iter()
        .filter(|h| a.authorize_host(h, "monitor").is_ok())
        .collect())
}
pub(crate) async fn readings(hosts: &[Host]) -> Result<HashMap<String, V>> {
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
    pub(super) async fn fleet_ticket(&self, tx: Tx, a: &Actor, c: &Command<'_>) -> Result<V> {
        a.require("monitor")?;
        // Serialize with access invalidations before inspecting membership.
        let mut ctx = tx.ticket_context(a, "!fleet", c.credential).await?;
        let scope = |items: Vec<Host>| {
            items
                .into_iter()
                .map(|h| (h.id, h.generation))
                .collect::<Epochs>()
        };
        let epochs = scope(visible(&tx, a).await?);
        tx.commit().await?;
        if epochs.is_empty() || epochs.len() > 96 || json!(epochs).to_string().len() > 1300 {
            return Ok(json!({"aggregateOnly":true}));
        }
        ctx["epochs"] = json!(epochs);
        let ticket = worker("ticket", &ctx).await?;
        let tx = self.store.begin().await?;
        let current = tx.identify(c.credential, false).await?;
        ensure(
            current.role == a.role && scope(visible(&tx, &current).await?) == epochs,
            DENY,
        )?;
        tx.commit().await?;
        Ok(ticket)
    }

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
        // A single host request never loads peers from the worker. Send only
        // currently authorized navigation IDs, without their metrics or rules.
        let switches = c.body["host"].as_str().map(|id| {
            permitted
                .iter()
                .filter(|h| h.id != id)
                .take(7)
                .map(|h| h.id.clone())
                .collect::<Vec<_>>()
        });
        let mut rows = Vec::new();
        for h in permitted {
            if versions.get(&h.id) != Some(&h.generation) {
                continue;
            }
            let mut row = data.remove(&h.id).unwrap_or_else(|| json!({"id":h.id}));
            if let Some(ids) = &switches {
                row["switches"] = json!(ids);
            }
            row["thresholds"] = crate::monitoring::domain::metrics::thresholds(&h.rules);
            row["trafficWarning"] = h.rules["traffic"]["warning"].clone();
            row["grp"] = json!(h.grp);
            row["timeout"] = json!(
                h.rules["offline"]
                    .as_i64()
                    .unwrap_or(180)
                    .max(h.rules["idle"].as_i64().unwrap_or(60) + 5)
            );
            row["os"] = json!(h.os);
            row["asset"] = h.rules["asset"].clone();
            row["probes"] = h.rules["probes"].clone();
            rows.push(row);
        }
        Ok(V::Array(rows))
    }
}
