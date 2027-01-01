use super::repository;
use std::time::Duration;
pub async fn fulfill(url: &str) -> anyhow::Result<()> {
    let db = repository::worker(url).await?;
    loop {
        match repository::delivery_job(&db).await {
            Ok(Some(job)) => {
                let outcome = match repository::deliver(&db, &job, false).await {
                    Ok(true) => continue,
                    Ok(false) => "lease_lost",
                    Err(err) => {
                        eprintln!(
                            "{}",
                            crate::domain::json!({"event":"delivery_failed","order":job["order_id"],"class":err.0.code()})
                        );
                        match repository::deliver(&db, &job, true).await {
                            Ok(true) => "retry_scheduled",
                            Ok(false) => "lease_lost",
                            Err(_) => "report_failed",
                        }
                    }
                };
                eprintln!(
                    "{}",
                    crate::domain::json!({"event":outcome,"order":job["order_id"]})
                );
            }
            Ok(None) => tokio::time::sleep(Duration::from_millis(450)).await,
            Err(_) => {
                eprintln!(
                    "{}",
                    crate::domain::json!({"event":"delivery_claim_failed"})
                );
                tokio::time::sleep(Duration::from_secs(2)).await
            }
        }
    }
}
