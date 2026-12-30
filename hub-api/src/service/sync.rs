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
                    values.push(json!({"host":h.id,"region":h.grp,"digest":digest,"rules":h.rules,"probes":probes,"revision":h.monitor_rev,"generation":h.generation}));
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
                ids.push(h);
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
    async fn import_events(&self, hosts: &[&Host]) -> Result<()> {
        let names = hosts.iter().map(|h| &h.id).collect::<Vec<_>>();
        let mut after = hosts.iter().map(|h| h.incident_cursor).min().ok_or(DOWN)?;
        for _ in 0..8 {
            let page = worker("incidents", &json!({"hosts":names,"after":after})).await?;
            let next = num(&page, "cursor")?;
            let events = page["events"].as_array().ok_or(DOWN)?;
            ensure(
                next >= after && events.len() <= 200 && (events.is_empty() || next > after),
                DOWN,
            )?;
            if events.is_empty() {
                break;
            }
            for e in events {
                ensure(
                    hosts.iter().any(|h| {
                        e["host"] == h.id && e["generation"].as_i64().unwrap_or(0) == h.generation
                    }),
                    DOWN,
                )?;
            }
            let tx = self.store.begin().await?;
            tx.advance_feed(hosts, next).await?;
            tx.ingest(events.clone()).await?;
            tx.commit().await?;
            if page["more"] != true {
                break;
            }
            after = next;
        }
        Ok(())
    }
    async fn archive(&self, hosts: &[String], mut from: i64, end: i64) -> Result<()> {
        while from < end {
            let until = (from + 3600).min(end);
            let mut reduced = BTreeMap::new();
            let mut generations = BTreeMap::new();
            pages(hosts, from, until, None, |row| {
                let host = key(&row, "host")?.to_owned();
                generations.insert(host.clone(), row["generation"].as_i64().unwrap_or(0));
                accumulate(reduced.entry(host).or_default(), &[row])
            })
            .await?;
            let mut rows = vec![];
            for (host, items) in reduced {
                for ((source, hour), mut data) in items {
                    data["generation"] = json!(generations[&host]);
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
