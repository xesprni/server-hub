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
    let mut out = vec![];
    pages(hosts, from, until, source, |v| {
        out.push(v);
        Ok(())
    })
    .await?;
    Ok(out)
}
pub async fn pages(
    hosts: &[String],
    from: i64,
    until: i64,
    source: Option<&str>,
    mut add: impl FnMut(V) -> Result<()>,
) -> Result<()> {
    ensure(until > from && until - from <= 32 * 86400, BAD)?;
    let mut last = None;
    loop {
        let cursor=last.as_ref().map(|(at,host,source):&(i64,String,String)|json!({"at":at,"host":host,"source":source}));
        let response = worker(
            "history",
            &json!({"hosts":hosts,"source":source,"from":from,"until":until,"cursor":cursor}),
        )
        .await?;
        let V::Array(rows) = response else {
            return Err(DOWN);
        };
        let len = rows.len();
        ensure(len <= 1000, DOWN)?;
        for row in rows {
            let key = (
                num(&row, "at")?,
                key(&row, "host")?.to_owned(),
                key(&row, "source")?.to_owned(),
            );
            ensure(
                (from..until).contains(&key.0)
                    && hosts.contains(&key.1)
                    && source.is_none_or(|s| s == key.2)
                    && last.as_ref().is_none_or(|prev| prev < &key),
                DOWN,
            )?;
            last = Some(key);
            add(row)?
        }
        if len < 1000 {
            return Ok(());
        }
    }
}
