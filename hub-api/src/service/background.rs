//! Never retain a database transaction during remote calls or SMTP.
use super::*;
use crate::{
    domain::metrics::aggregate,
    integration::{
        mail::Sender,
        worker::{recent, worker},
    },
};
use std::{collections::BTreeMap, env, time::Duration};
impl Hub {
    pub async fn run_background(self) {
        let watchdog = self.clone();
        tokio::spawn(async move {
            loop {
                if let Err(e) = watchdog.watch().await {
                    eprintln!("release watchdog: {}", e.1)
                }
                tokio::time::sleep(Duration::from_secs(1)).await;
            }
        });
        loop {
            let at = now();
            if self
                .store
                .maintain(
                    at,
                    at - setting("RESULT_TTL", 3600),
                    at - setting("ARCHIVE_DAYS", 365) * 86400,
                    at - setting("UPGRADE_TIMEOUT", 300),
                )
                .await
                .is_err()
            {
                eprintln!("maintenance pending")
            }
            if env::var("MONITOR_URL").is_ok_and(|s| !s.is_empty()) && self.sync().await.is_err() {
                eprintln!("monitor sync pending")
            }
            if Sender::configured() && self.mail().await.is_err() {
                eprintln!("notification pending")
            }
            tokio::time::sleep(Duration::from_secs(setting("SYNC_SECONDS", 120) as u64)).await
        }
    }
    async fn watch(&self) -> Result<()> {
        let tx = self.store.begin().await?;
        tx.expire_deployments(None, now()).await?;
        tx.commit().await
    }
    async fn mail(&self) -> anyhow::Result<()> {
        let mailer = Sender::new()?;
        let claimed = self.store.claim_mail(now()).await?;
        let mut results = vec![];
        for item in claimed {
            let sent = mailer.send(&item).await.is_ok();
            results.push(json!({"id":item.id,"attempt":item.attempt,"sent":sent.then(now),"retry_at":now()+2_i64.pow(item.attempt.min(10) as u32)}));
        }
        self.store.mail_results(results).await?;
        Ok(())
    }
    async fn sync(&self) -> Result<()> {
        let feeds = self.store.monitor_hosts().await?;
        let end = now() / 3600 * 3600;
        let mut windows = BTreeMap::<i64, Vec<String>>::new();
        for batch in feeds.chunks(30) {
            let mut updated = vec![];
            let mut changes = vec![];
            let mut hosts = vec![];
            for feed in batch {
                let h = &feed.host;
                if h.synced != h.rev {
                    let digest = if h.policy.iter().any(|p| p == "monitor") {
                        feed.digest.as_deref()
                    } else {
                        None
                    };
                    let probes = if h.policy.iter().any(|p| p == "probe") {
                        h.rules["probes"].clone()
                    } else {
                        json!([])
                    };
                    changes.push(json!({"host":h.id,"region":h.grp,"digest":digest,"rules":h.rules,"probes":probes}));
                    updated.push((h.id.clone(), h.rev));
                }
                if !h.revoked {
                    hosts.push(h.id.clone());
                    let from = feed.cursor.unwrap_or(end - 21600).max(end - 30 * 86400) - 3600;
                    windows.entry(from).or_default().push(h.id.clone());
                }
            }
            if !changes.is_empty() {
                for group in payloads(changes) {
                    worker("configure", &json!({"changes":group})).await?;
                }
                self.store.synced(&updated).await?;
            }
            if !hosts.is_empty() {
                let events = worker("incidents", &json!({"hosts":hosts})).await?;
                let events = events.as_array().ok_or(DOWN)?;
                ensure(
                    events.iter().all(|e| {
                        e["host"]
                            .as_str()
                            .is_some_and(|s| hosts.iter().any(|h| h == s))
                    }),
                    DOWN,
                )?;
                let tx = self.store.begin().await?;
                tx.ingest(events.clone()).await?;
                tx.commit().await?;
            }
        }
        for (from, group) in windows {
            for hosts in group.chunks(30) {
                self.archive(hosts, from, end).await?;
            }
        }
        Ok(())
    }
    async fn archive(&self, hosts: &[String], mut from: i64, end: i64) -> Result<()> {
        while from < end {
            let until = (from + 3600).min(end);
            let values = recent(hosts, from, until, None).await?;
            let mut by_host = BTreeMap::<String, Vec<V>>::new();
            for v in values {
                let key = key(&v, "host")?.to_string();
                ensure(hosts.contains(&key), DOWN)?;
                by_host.entry(key).or_default().push(v)
            }
            let mut rows = vec![];
            for (host, values) in by_host {
                for ((source, hour), v) in aggregate(&values)? {
                    rows.push((host.clone(), source, hour, v));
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
