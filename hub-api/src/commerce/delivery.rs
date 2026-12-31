use super::repository;
use std::time::Duration;
pub async fn fulfill(url: &str) -> anyhow::Result<()> {
    let db = repository::worker(url).await?;
    loop {
        match repository::delivery_job(&db).await {
            Ok(Some(job)) => {
                if repository::deliver(&db, &job, false).await.is_err() {
                    let _ = repository::deliver(&db, &job, true).await;
                }
            }
            Ok(None) => tokio::time::sleep(Duration::from_millis(450)).await,
            Err(_) => tokio::time::sleep(Duration::from_secs(2)).await,
        }
    }
}
