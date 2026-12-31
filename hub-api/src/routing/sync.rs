use super::*;
use domain::{Snapshot, Source, difference};
use std::{sync::Arc, time::Duration};
use tokio::sync::Semaphore;
static LIMIT: std::sync::LazyLock<Arc<Semaphore>> =
    std::sync::LazyLock::new(|| Arc::new(Semaphore::new(2)));

pub(super) async fn claim(tx: &Tx, s: &mut Source, actor: &str) -> Result<V> {
    if s.running != 0 {
        if !s.expired() {
            return Ok(json!({"started":false,"run":s.running}));
        }
        tx.routing_finish(s.running, "failed", "", json!({"error":"expired"}))
            .await?;
    }
    s.running = tx.routing_start(s.id, actor, &s.active).await?;
    s.started = now();
    tx.save_source(s).await?;
    Ok(
        json!({"started":true,"id":s.id,"run":s.running,"previous":s.active,"actor":actor,"origin":s.origin}),
    )
}

pub(super) async fn diff(tx: &Tx, old: &str, new: &str) -> Result<V> {
    Ok(difference(
        &tx.routing_digests(old).await?,
        &tx.routing_digests(new).await?,
    ))
}
pub(super) fn stats(diff: &V) -> V {
    let mut counts = json!({});
    for name in ["added", "modified", "removed", "renamed"] {
        counts[name] = json!(diff[name].as_array().map(Vec::len));
    }
    counts
}

impl Hub {
    async fn routing_complete(
        &self,
        job: &V,
        result: std::result::Result<Option<Snapshot>, &str>,
    ) -> Result<()> {
        let tx = self.store.begin().await?;
        // Take the publication lock before the per-source row, as for plan and link changes.
        tx.serialize("routing:mutations").await?;
        let mut s = tx.source(num(job, "id")?, true).await?;
        ensure(
            job["run"] == s.running && job["previous"] == s.active && !s.expired(),
            CONFLICT,
        )?;
        let actor = job["actor"].as_str().ok_or(DOWN)?;
        if actor != "$scheduler" && result.is_ok() {
            let current = tx.actor(actor).await?;
            ensure(current.scope.is_empty() && s.writable(&current), DENY)?;
        }
        s.checked = now();
        s.error.clear();
        let (status, details, code) = match result {
            Ok(Some(snapshot)) => {
                let version = snapshot.sha.clone();
                tx.save_snapshot(snapshot).await?;
                let changes = diff(&tx, &s.active, &version).await?;
                s.active = version;
                s.synced = now();
                ("ready", stats(&changes), 200)
            }
            Ok(None) => ("unchanged", json!({}), 200),
            Err(error) => {
                s.error = error.to_owned();
                (
                    "failed",
                    json!({"error":error}),
                    if error == "permission_denied" {
                        403
                    } else {
                        503
                    },
                )
            }
        };
        tx.routing_finish(
            s.running,
            status,
            if code == 200 { &s.active } else { "" },
            details,
        )
        .await?;
        tx.audit(Audit {
            actor,
            action: "routingSyncResult",
            target: &s.id.to_string(),
            result: code,
            request_id: None,
        })
        .await?;
        s.running = 0;
        s.revision += 1;
        tx.save_source(&s).await?;
        tx.commit().await
    }
    pub(super) async fn routing_fetch(self, job: V) {
        let Ok(permit) =
            tokio::time::timeout(Duration::from_secs(60), LIMIT.clone().acquire_owned()).await
        else {
            let _ = self.routing_complete(&job, Err("busy")).await;
            return;
        };
        let Ok(_permit) = permit else { return };
        let previous = job["previous"].as_str().unwrap_or_default().to_owned();
        let Ok(origin) = domain::Origin::parse(&job["origin"]) else {
            return;
        };
        #[cfg(feature = "lab")]
        if origin.repo.starts_with("fixture/")
            && let Ok(ms) = std::env::var("ROUTING_LAB_FETCH_DELAY_MS")
        {
            tokio::time::sleep(Duration::from_millis(
                ms.parse::<u64>().unwrap_or_default().min(5000),
            ))
            .await;
        }
        let fetched = tokio::time::timeout(
            Duration::from_secs(430),
            integration::fetch(origin, previous),
        )
        .await;
        let result = match fetched {
            Ok(Ok(snapshot)) => Ok(snapshot),
            Ok(Err(BAD)) => Err("invalid_source"),
            Ok(Err(DENY)) => Err("source_blocked"),
            Ok(Err(_)) => Err("unavailable"),
            Err(_) => Err("timeout"),
        };
        if let Err(e) = self.routing_complete(&job, result).await
            && self
                .routing_complete(
                    &job,
                    Err(if matches!(e, DENY | AUTH | MISSING) {
                        "permission_denied"
                    } else {
                        "commit_failed"
                    }),
                )
                .await
                .is_err()
        {
            eprintln!("routing sync lease lost or storage unavailable")
        }
    }
    async fn routing_timer(&self) -> Result<()> {
        let tx = self.store.begin().await?;
        let list = tx.sources(None).await?;
        tx.commit().await?;
        #[cfg(feature = "lab")]
        if let Ok(ms) = std::env::var("ROUTING_LAB_SCAN_DELAY_MS")
            && !list.is_empty()
        {
            eprintln!("lab: routing scan snapshot");
            tokio::time::sleep(Duration::from_millis(
                ms.parse::<u64>().unwrap_or_default().min(5000),
            ))
            .await;
        }
        for entry in list.into_iter().filter(|s| s.due() || s.expired()) {
            let tx = self.store.begin().await?;
            let mut s = match tx.source(entry.id, true).await {
                Err(MISSING) => {
                    tx.rollback().await?;
                    continue;
                }
                result => result?,
            };
            if s.expired() {
                tx.routing_finish(s.running, "failed", "", json!({"error":"expired"}))
                    .await?;
                s.running = 0;
                s.checked = now();
                s.error = "expired".into();
                s.revision += 1;
                tx.save_source(&s).await?;
                tx.audit(Audit {
                    actor: "$scheduler",
                    action: "routingSyncExpired",
                    target: &s.id.to_string(),
                    result: 503,
                    request_id: None,
                })
                .await?;
            } else if s.due() && LIMIT.available_permits() > 0 {
                let job = claim(&tx, &mut s, "$scheduler").await?;
                tx.commit().await?;
                tokio::spawn(self.clone().routing_fetch(job));
                continue;
            }
            tx.commit().await?;
        }
        Ok(())
    }
    pub(crate) async fn routing_scheduler(self) {
        loop {
            if self.routing_timer().await.is_err() {
                eprintln!("routing scheduler unavailable");
            }
            #[cfg(feature = "lab")]
            if std::env::var_os("ROUTING_LAB_SCAN_DELAY_MS").is_some() {
                tokio::time::sleep(Duration::from_secs(2)).await;
                continue;
            }
            tokio::time::sleep(Duration::from_secs(60)).await;
        }
    }
}
