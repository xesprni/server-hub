use crate::domain::*;
use std::collections::BTreeMap;
pub type Epochs = BTreeMap<String, i64>;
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
    host: &str,
    generation: i64,
    from: i64,
    until: i64,
    source: Option<&str>,
) -> Result<Vec<V>> {
    let mut out = vec![];
    let mut epochs = Epochs::from([(host.to_owned(), generation)]);
    read_pages(&mut epochs, from, until, source, false, |v| {
        out.push(v);
        Ok(())
    })
    .await?;
    ensure(epochs.contains_key(host), CONFLICT)?;
    Ok(out)
}
pub async fn pages(
    epochs: &mut Epochs,
    from: i64,
    until: i64,
    source: Option<&str>,
    add: impl FnMut(V) -> Result<()>,
) -> Result<()> {
    read_pages(epochs, from, until, source, true, add).await
}
async fn read_pages(
    epochs: &mut Epochs,
    from: i64,
    until: i64,
    source: Option<&str>,
    require_complete: bool,
    mut add: impl FnMut(V) -> Result<()>,
) -> Result<()> {
    ensure(until > from && until - from <= 32 * 86400, BAD)?;
    let requested = epochs.clone();
    let hosts = requested.keys().collect::<Vec<_>>();
    let mut last = None;
    loop {
        let cursor=last.as_ref().map(|(at,host,source):&(i64,String,String)|json!({"at":at,"host":host,"source":source}));
        let response = worker(
            "history",
            &json!({"hosts":hosts,"epochs":requested,"source":source,"from":from,"until":until,"cursor":cursor}),
        )
        .await?;
        let pending = response["pending"].as_array().ok_or(DOWN)?;
        epochs.retain(|host, g| {
            response["epochs"][host.as_str()] == *g
                && (!require_complete || source.is_some() || !pending.iter().any(|p| p == host))
        });
        let V::Array(rows) = response["rows"].clone() else {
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
                    && requested.contains_key(&key.1)
                    && source.is_none_or(|s| s == key.2)
                    && last.as_ref().is_none_or(|prev| prev < &key),
                DOWN,
            )?;
            if row["generation"] != requested[&key.1] {
                epochs.remove(&key.1);
                last = Some(key);
                continue;
            }
            last = Some(key);
            add(row)?
        }
        if len < 1000 {
            return Ok(());
        }
    }
}
