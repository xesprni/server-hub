use super::*;
use crate::{
    monitoring::domain::metrics::accumulate,
    monitoring::integration::worker::{Epochs, pages, worker},
};
use std::collections::BTreeMap;
impl Hub {
    pub(crate) async fn push_monitor(&self) -> Result<()> {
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
                    let mut rules = h.rules.clone();
                    if let Some(obj) = rules.as_object_mut() {
                        obj.remove("renewal");
                        if let Some(asset) = obj.remove("asset") {
                            obj.insert(
                                "renewal".into(),
                                json!({"expires":asset["expires"],"lead":asset["lead"]}),
                            );
                        }
                    }
                    values.push(json!({"host":h.id,"region":h.grp,"digest":digest,"rules":rules,"probes":probes,"revision":h.monitor_rev,"generation":h.generation}));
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
    pub(crate) async fn sync(&self, replay: bool) -> Result<()> {
        let end = now() / 3600 * 3600;
        let mut after = String::new();
        loop {
            let hosts = self.store.monitor_hosts(&after).await?;
            if hosts.is_empty() {
                break;
            }
            let mut windows = BTreeMap::<i64, Vec<&Host>>::new();
            let mut groups = BTreeMap::<i64, Vec<&Host>>::new();
            for feed in &hosts {
                let h = &feed.host;
                after.clone_from(&h.id);
                if h.revoked || !h.policy.iter().any(|p| p == "monitor") {
                    continue;
                }
                groups.entry(h.incident_cursor / 200).or_default().push(h);
                let start = feed.cursor.unwrap_or(end - 21600).max(end - 30 * 86400);
                let from = if replay || start < end {
                    start - 3600
                } else {
                    start
                };
                if from < end {
                    windows.entry(from).or_default().push(h)
                }
            }
            for batch in groups.values().rev().flat_map(|g| g.chunks(30)) {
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
        let mut active = hosts.to_vec();
        let mut after = hosts.iter().map(|h| h.incident_cursor).min().ok_or(DOWN)?;
        for _ in 0..8 {
            let epochs = identities(&active);
            let page = worker(
                "incidents",
                &json!({"hosts":epochs.keys().collect::<Vec<_>>(),"after":after,"epochs":epochs}),
            )
            .await?;
            active.retain(|h| page["epochs"][&h.id] == h.generation);
            if active.is_empty() {
                break;
            }
            let next = num(&page, "cursor")?;
            let events = page["events"].as_array().ok_or(DOWN)?;
            ensure(
                next >= after && events.len() <= 200 && (events.is_empty() || next > after),
                DOWN,
            )?;
            if events.is_empty() {
                break;
            }
            let tx = self.store.begin().await?;
            let valid = tx.current_feeds(&active).await?;
            active.retain(|h| {
                valid.get(&h.id) == Some(&h.generation)
                    && !events
                        .iter()
                        .any(|e| e["host"] == h.id && e["generation"] != h.generation)
            });
            if active.is_empty() {
                tx.commit().await?;
                break;
            }
            let entries = events
                .iter()
                .filter(|e| active.iter().any(|h| e["host"] == h.id))
                .cloned()
                .collect();
            tx.advance_feed(&active, next).await?;
            tx.ingest(entries).await?;
            tx.commit().await?;
            if page["more"] != true {
                break;
            }
            after = next;
        }
        Ok(())
    }
    async fn archive(&self, hosts: &[&Host], mut from: i64, end: i64) -> Result<()> {
        let mut generations = identities(hosts);
        while from < end && !generations.is_empty() {
            let until = (from + 3600).min(end);
            let mut reduced = BTreeMap::new();
            let mut invalid = std::collections::BTreeSet::new();
            pages(&mut generations, from, until, None, |row| {
                let host = key(&row, "host")?.to_owned();
                if accumulate(reduced.entry(host.clone()).or_default(), &[row]).is_err() {
                    invalid.insert(host);
                }
                Ok(())
            })
            .await?;
            if !invalid.is_empty() {
                eprintln!("hour paused for {} invalid streams", invalid.len());
                generations.retain(|k, _| !invalid.contains(k));
            }
            let mut rows = vec![];
            for (host, items) in reduced {
                if !generations.contains_key(&host) {
                    continue;
                }
                for ((source, hour), mut data) in items {
                    data["generation"] = json!(generations[&host]);
                    rows.push((host.clone(), source, hour, data))
                }
            }
            let tx = self.store.begin().await?;
            tx.archive(&generations, until, rows).await?;
            tx.commit().await?;
            from = until;
        }
        Ok(())
    }
}
fn identities(hosts: &[&Host]) -> Epochs {
    hosts.iter().map(|h| (h.id.clone(), h.generation)).collect()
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
