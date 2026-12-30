use crate::domain::*;
use std::{env, sync::OnceLock, time::Duration};
static CLIENT: OnceLock<reqwest::Client> = OnceLock::new();
pub async fn worker(path: &str, v: &V) -> Result<V> {
    let url = env::var("MONITOR_URL").map_err(|_| DOWN)?;
    let key = env::var("CONTROL_KEY").map_err(|_| DOWN)?;
    if CLIENT.get().is_none() {
        let _ = CLIENT.set(
            reqwest::Client::builder()
                .timeout(Duration::from_secs(6))
                .redirect(reqwest::redirect::Policy::none())
                .build()
                .map_err(|_| DOWN)?,
        );
    }
    let client = CLIENT.get().ok_or(DOWN)?;
    client
        .post(format!("{url}/{path}"))
        .bearer_auth(key)
        .json(v)
        .send()
        .await
        .and_then(|r| r.error_for_status())
        .map_err(|_| DOWN)?
        .json()
        .await
        .map_err(|_| DOWN)
}

pub async fn recent(
    hosts: &[String],
    from: i64,
    until: i64,
    source: Option<&str>,
) -> Result<Vec<V>> {
    ensure(until - from <= 32 * 86400, BAD)?;
    let mut result = Vec::new();
    loop {
        let page = worker(
            "history",
            &json!({"hosts":hosts,"source":source,"from":from,"until":until,"offset":result.len()}),
        )
        .await?;
        let page = page.as_array().ok_or(DOWN)?;
        ensure(page.len() <= 1000 && result.len() < 50000, DOWN)?;
        result.extend_from_slice(page);
        if page.len() < 1000 {
            return Ok(result);
        }
    }
}
