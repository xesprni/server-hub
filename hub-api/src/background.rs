//! No database transaction or lock crosses an external call.
use crate::integration::mail::Sender;
use crate::{config::setting, domain::*, service::Hub};
use std::{env, time::Duration};
use tokio::time::sleep;
impl Hub {
    pub async fn run_background(self) {
        let watchdog = self.clone();
        tokio::spawn(async move {
            loop {
                if let Err(e) = watchdog.watch().await {
                    eprintln!("release watchdog: {e}")
                }
                sleep(Duration::from_secs(1)).await
            }
        });
        if Sender::configured() {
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
                .store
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
        tx.expire_deployments(None, now()).await?;
        tx.commit().await
    }

    async fn mail(&self) -> anyhow::Result<()> {
        let mailer = Sender::new()?;
        for item in self.store.claim_mail(now()).await? {
            let ok = mailer.send(&item).await.is_ok();
            let sent = if ok {
                Some(now())
            } else if i64::from(item.attempt) >= setting("MAIL_ATTEMPTS", 8).min(20) {
                Some(-1)
            } else {
                None
            };
            if !ok {
                eprintln!(
                    "SMTP delivery failed (attempt {}, terminal {})",
                    item.attempt,
                    sent.is_some()
                )
            }
            self.store.mail_results(vec![json!({"id":item.id,"attempt":item.attempt,"sent":sent,"retry_at":now()+2_i64.pow(item.attempt.min(10) as u32)})]).await?;
        }
        Ok(())
    }
}
