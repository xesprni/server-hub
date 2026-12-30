use super::*;
use crate::{
    domain::metrics::accumulate,
    integration::worker::{pages, worker},
};
use std::collections::BTreeMap;
impl Hub {
    pub(super) async fn push_monitor(&self) -> Result<()> {
        let mut after = String::new();
        loop {
            let hosts = self.store.monitor_hosts(&after).await?;
            if hosts.is_empty() {
                break;
            }
            for batch in hosts.chunks(30) {
                let mut values = vec![];
                for feed in batch {
                    let h = &feed.host;
                    after.clone_from(&h.id);
                    if h.synced == h.monitor_rev {
                        continue;
                    }
                    let digest = if !h.revoked && h.policy.iter().any(|c| c == "monitor") {
                        feed.digest.as_deref()
                    } else {
                        None
                    };
                    let probes = if h.policy.iter().any(|c| c == "probe") {
                        h.rules["probes"].clone()
                    } else {
                        json!([])
                    };
                    values.push(json!({"host":h.id,"region":h.grp,"digest":digest,"rules":h.rules,"probes":probes,"revision":h.monitor_rev}));
                }
                // Always deliver tombstones separately. A malformed neighbour cannot delay revocation.
                let (disable, enable) = values.into_iter().partition(|v| v["digest"].is_null());
                for changes in [disable, enable] {
                    let mut pending = payloads(changes);
                    while let Some(mut group) = pending.pop() {
                        match worker("configure", &json!({"changes":group})).await {
                            Ok(v) if v["ok"] == true => {
                                let updated = group
                                    .iter()
                                    .map(|v| Ok((key(v, "host")?.to_owned(), num(v, "revision")?)))
                                    .collect::<Result<Vec<_>>>()?;
                                self.store.synced(&updated).await?;
                            }
                            _ if group.len() > 1 => {
                                pending.push(group.split_off(group.len() / 2));
                                pending.push(group)
                            }
                            _ => eprintln!(
                                "configuration delivery failed, revision {} pending",
                                group[0]["revision"]
                            ),
                        }
                    }
                }
            }
            if hosts.len() < 120 {
                break;
            }
        }
        let tx = self.store.begin().await?;
        let pending = tx.settings().await?;
        tx.commit().await?;
        if let Some(s) = pending.filter(|v| v["pending"] == true) {
            self.apply_settings(s).await?;
        }
        Ok(())
    }
    pub(super) async fn sync(&self, replay: bool) -> Result<()> {
        let end = now() / 3600 * 3600;
        let mut after = String::new();
        loop {
            let hosts = self.store.monitor_hosts(&after).await?;
            if hosts.is_empty() {
                break;
            }
            let mut windows = BTreeMap::<i64, Vec<String>>::new();
            let mut ids = vec![];
            for feed in &hosts {
                let h = &feed.host;
                after.clone_from(&h.id);
                if h.revoked {
                    continue;
                }
                ids.push(h.id.clone());
                let start = feed.cursor.unwrap_or(end - 21600).max(end - 30 * 86400);
                let from = if replay || start < end {
                    start - 3600
                } else {
                    start
                };
                if from < end {
                    windows.entry(from).or_default().push(h.id.clone())
                }
            }
            for batch in ids.chunks(30) {
                if let Err(e) = self.import_events(batch).await {
                    eprintln!("incident batch {}: {e}", batch.len())
                }
            }
            for (from, group) in windows {
                for batch in group.chunks(30) {
                    if let Err(e) = self.archive(batch, from, end).await {
                        eprintln!("hourly archive from {from}: {e}")
                    }
                }
            }
            if hosts.len() < 120 {
                break;
            }
        }
        Ok(())
    }
    async fn import_events(&self, hosts: &[String]) -> Result<()> {
        let events = worker("incidents", &json!({"hosts":hosts})).await?;
        let V::Array(events) = events else {
            return Err(DOWN);
        };
        ensure(
            events.iter().all(|e| {
                e["host"]
                    .as_str()
                    .is_some_and(|s| hosts.iter().any(|h| h == s))
            }),
            DOWN,
        )?;
        let tx = self.store.begin().await?;
        tx.ingest(events).await?;
        tx.commit().await
    }
    async fn archive(&self, hosts: &[String], mut from: i64, end: i64) -> Result<()> {
        while from < end {
            let until = (from + 3600).min(end);
            let mut reduced = BTreeMap::new();
            pages(hosts, from, until, None, |row| {
                let host = key(&row, "host")?.to_owned();
                accumulate(reduced.entry(host).or_default(), &[row])
            })
            .await?;
            let mut rows = vec![];
            for (host, items) in reduced {
                for ((source, hour), data) in items {
                    rows.push((host.clone(), source, hour, data))
                }
            }
            let tx = self.store.begin().await?;
            tx.archive(hosts, until, rows).await?;
            tx.commit().await?;
            from = until;
        }
        Ok(())
    }
}
fn payloads(changes: Vec<V>) -> Vec<Vec<V>> {
    let mut out = vec![];
    let mut buffer = vec![];
    let mut length = 0;
    for change in changes {
        let n = change.to_string().len() + 1;
        if length + n > 64000 && !buffer.is_empty() {
            out.push(std::mem::take(&mut buffer));
            length = 0;
        }
        length += n;
        buffer.push(change);
    }
    if !buffer.is_empty() {
        out.push(buffer)
    }
    out
}
