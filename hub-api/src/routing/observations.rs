//! One outbound lease per database, across replicas and credentials.
//! No socket, transaction or database connection is held while queuing.
use super::*;
use domain::{Origin, Snapshot};
use integration::{
    rate,
    routeviews::{self, Observation, Reply},
};
use repository::Slot;
use tokio::time::{Duration, Instant, sleep, timeout_at};

pub(super) async fn deadline(tx: &Tx, origin: &Origin) -> Result<i64> {
    if origin.observed() {
        tx.observation_deadline().await
    } else {
        Ok(rate::github_deadline())
    }
}
pub(super) async fn fetch(
    hub: &Hub,
    run: i64,
    origin: Origin,
    active: String,
) -> Result<Option<Snapshot>> {
    if !origin.observed() {
        return integration::fetch(origin, active).await;
    }
    let request = Observation::new(&origin)?;
    let gap = request.spacing();
    // The local deadline starts before acquiring the 35 s lease. A slow
    // reservation cannot extend the network operation beyond ownership.
    let stop = loop {
        let stop = Instant::now() + Duration::from_secs(25);
        let tx = hub.store.begin().await?;
        let slot = tx.observation_slot(run).await?;
        tx.commit().await?;
        match slot {
            Slot::Acquired => break stop,
            Slot::Wait(ms) => sleep(Duration::from_millis(ms)).await,
            Slot::Cooling => return Err(rate::LIMITED),
        }
    };
    let result = if Instant::now() < stop {
        timeout_at(stop, request.send()).await.unwrap_or(Err(DOWN))
    } else {
        Err(DOWN)
    };
    let retry = match &result {
        Ok(Reply::Limited(t)) => Some(*t),
        _ => None,
    };
    let tx = hub.store.begin().await?;
    tx.observation_done(run, gap, retry, matches!(result, Ok(Reply::Body(_))))
        .await?;
    tx.commit().await?;
    match result? {
        Reply::Limited(_) => Err(rate::LIMITED),
        Reply::Body(bytes) => routeviews::convert(origin, active, bytes).await,
    }
}
