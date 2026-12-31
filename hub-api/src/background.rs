//! No database transaction or lock crosses an external call.
use crate::monitoring::mail_configured;
use crate::{config::setting, domain::*, service::Hub};
use std::{env, time::Duration};
use tokio::time::sleep;
impl Hub {
    pub async fn run_background(self) {
        tokio::spawn(self.clone().routing_scheduler());
        let watchdog = self.clone();
        tokio::spawn(async move {
            loop {
                if let Err(e) = watchdog.watch().await {
                    eprintln!("release watchdog: {e}")
                }
                sleep(Duration::from_secs(1)).await
            }
        });
        if mail_configured() {
            let hub = self.clone();
            tokio::spawn(async move {
                loop {
                    if hub.mail().await.is_err() {
                        eprintln!(
                            "SMTP batch failed: check recipient configuration, relay or database"
                        )
                    }
                    sleep(Duration::from_secs(setting("MAIL_SECONDS", 5) as u64)).await
                }
            });
        }
        if env::var("MONITOR_URL").is_ok_and(|url| !url.is_empty()) {
            let hub = self.clone();
            tokio::spawn(async move {
                loop {
                    if let Err(e) = hub.flush_access().await {
                        eprintln!("monitor revocation retry: {e}")
                    }
                    sleep(Duration::from_secs(2)).await
                }
            });
            let hub = self.clone();
            tokio::spawn(async move {
                loop {
                    if let Err(e) = hub.push_monitor().await {
                        eprintln!("monitor configuration: {e}")
                    }
                    sleep(Duration::from_secs(setting("CONFIG_SECONDS", 5) as u64)).await
                }
            });
            let hub = self.clone();
            tokio::spawn(async move {
                let mut replay = 0;
                loop {
                    let at = now();
                    if let Err(e) = hub.sync(at >= replay).await {
                        eprintln!("monitor history: {e}")
                    }
                    if at >= replay {
                        replay = at + setting("RECHECK_SECONDS", 900)
                    }
                    sleep(Duration::from_secs(setting("SYNC_SECONDS", 120) as u64)).await
                }
            });
        }
        loop {
            let at = now();
            if let Err(e) = self
                .maintain(
                    at,
                    at - setting("RESULT_TTL", 3600),
                    at - setting("ARCHIVE_DAYS", 365) * 86400,
                    at - setting("UPGRADE_TIMEOUT", 300),
                )
                .await
            {
                eprintln!("database maintenance: {e}")
            }
            sleep(Duration::from_secs(setting("SYNC_SECONDS", 120) as u64)).await
        }
    }
    async fn watch(&self) -> Result<()> {
        let tx = self.store.begin().await?;
        crate::release::expire_deployments(&tx, None, now()).await?;
        tx.commit().await
    }

    async fn maintain(
        &self,
        at: i64,
        result_cutoff: i64,
        archive_cutoff: i64,
        upgrade_cutoff: i64,
    ) -> Result<()> {
        self.store.prune_events(at).await?;
        self.store.prune_commands(at).await?;
        self.store.prune_sessions(at).await?;
        self.store
            .expire_jobs(at, result_cutoff, upgrade_cutoff)
            .await?;
        self.store.prune_hours(archive_cutoff).await?;
        self.store.prune_transfers(at).await
    }
}
use crate::{
    accounts::{AccessEvents, SessionRetention},
    monitoring::ArchiveRetention,
    tasks::{FileRetention, JobRetention},
};
