use crate::{auth::Actor, hosts};
use hub_api::*;

use std::{collections::BTreeMap, env, time::Duration};

pub async fn worker(path: &str, v: &V) -> Result<V> {
    let url = env::var("MONITOR_URL").map_err(|_| DOWN)?;
    let key = env::var("CONTROL_KEY").map_err(|_| DOWN)?;
    let client = reqwest::Client::builder()
        .redirect(reqwest::redirect::Policy::none())
        .timeout(Duration::from_secs(6))
        .build()
        .map_err(|_| DOWN)?;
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
fn validate_rule(v: &V) -> Result<()> {
    ensure(v.is_object(), BAD)?;
    for (k, min, max) in [
        ("failures", 1, 100),
        ("idle", 2, 3600),
        ("fast", 1, 60),
        ("offline", 5, 86400),
    ] {
        if let Some(value) = v.get(k) {
            ensure(
                value.as_i64().is_some_and(|n| (min..=max).contains(&n)),
                BAD,
            )?
        }
    }
    for k in ["priority", "recipient"] {
        if v.get(k).is_some() {
            key(v, k)?;
        }
    }
    if let Some(value) = v.get("max") {
        ensure(value.is_number(), BAD)?;
    }
    if v.get("channels").is_some() {
        ensure(
            names(v, "channels")?
                .iter()
                .all(|s| matches!(s.as_str(), "smtp" | "webhook" | "telegram" | "inbox")),
            BAD,
        )?;
    }
    Ok(())
}
pub async fn manage(db: Db<'_>, a: &Actor, op: &str, v: &V) -> Result<V> {
    if op == "notifications" {
        a.require("monitor")?;
        return rows(sqlx::query("select i.data||jsonb_build_object('delivered',i.delivered,'attempts',i.mail_attempts) from incidents i join hosts h on h.id=i.host where $1 or h.grp=any($2) order by (i.data->>'at')::bigint desc limit 500")
            .bind(a.can("admin")).bind(&a.groups),db).await;
    }
    if op == "monitorSettings" {
        a.require("admin")?;
        let window = num(v, "window")?;
        ensure(
            window >= 60 && 3600 % window == 0 && (1..=365).contains(&num(v, "retention")?),
            BAD,
        )?;
        let settings = worker(
            "settings",
            &json!({"window":num(v,"window")?,"retention":num(v,"retention")?}),
        )
        .await?;
        sqlx::query("insert into monitor_settings(settings) values($1) on conflict(id) do update set settings=$1").bind(&settings).execute(db).await?;
        return Ok(settings);
    }
    let host = key(v, "host")?;
    let h = hosts::check(
        db,
        a,
        host,
        if matches!(op, "rules" | "setProbes") {
            "rules"
        } else {
            "monitor"
        },
    )
    .await?;
    let until = v["until"].as_i64().unwrap_or_else(now);
    let from = v["from"].as_i64().unwrap_or(until.saturating_sub(86400));
    ensure(
        from >= 0 && until > from && until - from <= 366 * 86400,
        BAD,
    )?;
    match op {
        "channels" => Ok(
            json!({"inbox":true,"independent":["webhook","telegram"],"smtp_configured":env::var_os("SMTP_HOST").is_some()}),
        ),
        "probes" => Ok(h.get::<V, _>("rules")["probes"].clone()),
        "setProbes" | "rules" => {
            let mut updated = h.get::<V, _>("rules");
            if op == "setProbes" {
                updated["probes"] = v["probes"].clone()
            }
            let rules = if op == "setProbes" {
                &updated
            } else {
                &v["rules"]
            };
            validate_rule(rules)?;
            if let Some(entries) = rules["targets"].as_object() {
                ensure(entries.len() <= 40, BAD)?;
                for (k, t) in entries {
                    ensure(id(k), BAD)?;
                    validate_rule(t)?
                }
            }
            if rules.get("probes").is_some() {
                names(rules, "probes")?;
            }
            ensure(rules.to_string().len() < 32000, BAD)?;
            sqlx::query("update hosts set rules=$2,rev=rev+1 where id=$1")
                .bind(host)
                .bind(rules)
                .execute(db)
                .await?;
            Ok(json!({"state":"pending"}))
        }
        "ruleList" => Ok(
            json!({"rules":h.get::<V,_>("rules"),"synced":h.get::<i64,_>("synced")==h.get::<i64,_>("rev")}),
        ),
        "summary"=> crate::history::summary(db,host,v["source"].as_str().unwrap_or("host"),from,until).await,
        "metrics" if v["step"] == "5m" => {
            Ok(json!(crate::history::recent(host,from,until,Some(v["source"].as_str().unwrap_or("host"))).await?))
        }
        "metrics" => {
            rows(
                sqlx::query("select to_jsonb(m) from metric_1h m where host=$1 and hour>=$2 and hour<$3 and source=$4
             order by hour limit 8800")
                    .bind(host)
                    .bind(from)
                    .bind(until)
                    .bind(v["source"].as_str().unwrap_or("host")),
                db,
            )
            .await
        }
        "incidents" => rows(sqlx::query("select data from incidents where host=$1 order by (data->>'at')::bigint desc limit 200").bind(host), db).await,
        "capacity" => worker("usage", v).await,
        "ticket" => worker("ticket", v).await,
        _ => Err(BAD),
    }
}
fn aggregate(values: &[V]) -> Result<BTreeMap<(String, i64), V>> {
    let mut hours = BTreeMap::new();
    for row in values {
        let hour = num(row, "at")? / 3600 * 3600;
        let e = hours
            .entry((key(row, "source")?.to_string(), hour))
            .or_insert(json!({"n":0,"total":0.0,"peak":0.0,"bytes":0,"failed":0,"windows":0}));
        for k in ["n", "failed", "bytes"] {
            e[k] = json!(num(e, k)?.checked_add(num(row, k)?).ok_or(BAD)?)
        }
        e["windows"] = json!(num(e, "windows")? + 1);
        let details = row["detail"]
            .as_str()
            .and_then(|s| serde_json::from_str::<V>(s).ok())
            .unwrap_or(V::Null);
        let seconds = details["window"].as_u64().unwrap_or(300).min(3600);
        e["coverage"] =
            json!((e["coverage"].as_f64().unwrap_or(0.) + seconds as f64 / 3600.).min(1.));
        e["total"] = json!(e["total"].as_f64().unwrap_or(0.) + row["total"].as_f64().ok_or(BAD)?);
        e["peak"] = json!(
            e["peak"]
                .as_f64()
                .unwrap_or(0.)
                .max(row["peak"].as_f64().ok_or(BAD)?)
        );
        e["avg"] = json!(e["total"].as_f64().unwrap_or(0.) / num(e, "n")?.max(1) as f64);
    }
    Ok(hours)
}
async fn sync(pool: &PgPool, h: &PgRow) -> Result<()> {
    let host = h.get::<&str, _>("id");
    let rev = h.get::<i64, _>("rev");
    if h.get::<i64, _>("synced") != rev {
        let rule = h.get::<V, _>("rules");
        let policy = h.get::<Vec<String>, _>("policy");
        let digest = if policy.contains(&"monitor".into()) {
            h.get::<Option<String>, _>("monitor")
        } else {
            None
        };
        let probes = if policy.contains(&"probe".into()) {
            rule["probes"].clone()
        } else {
            json!([])
        };
        worker("configure",&json!({"host":host,"region":h.get::<&str,_>("grp"),"digest":digest,"rules":rule,"probes":probes})).await?;
        sqlx::query("update hosts set synced=$2 where id=$1 and rev=$2")
            .bind(host)
            .bind(rev)
            .execute(pool)
            .await?;
    }
    if h.get::<bool, _>("revoked") {
        return Ok(());
    }
    let events = worker("incidents", &json!({"host":host})).await?;
    for e in events.as_array().ok_or(BAD)? {
        sqlx::query("insert into incidents(id,host,data) values($1,$2,$3) on conflict do nothing")
            .bind(key(e, "id")?)
            .bind(host)
            .bind(e)
            .execute(pool)
            .await?;
    }
    let end = now() / 3600 * 3600;
    let cursor: Option<i64> =
        sqlx::query_scalar("select until_hour from archive_cursors where host=$1")
            .bind(host)
            .fetch_optional(pool)
            .await?;
    let mut from = cursor.unwrap_or(end - 6 * 3600).max(end - 30 * 86400) - 3600;
    while from < end {
        let until = (from + 6 * 3600).min(end);
        let values = crate::history::recent(host, from, until, None).await?;
        let mut tx = pool.begin().await?;
        for ((source, hour), v) in aggregate(&values)? {
            sqlx::query("insert into metric_1h values($1,$2,$3,$4) on conflict(host,source,hour) do update set
             data=$4")
.bind(host)
.bind(source)
.bind(hour)
.bind(v).execute(&mut *tx).await?;
        }
        sqlx::query("insert into archive_cursors values($1,$2) on conflict(host) do update set until_hour=$2")
.bind(host)
.bind(until).execute(&mut *tx).await?;
        tx.commit().await?;
        from = until;
    }
    Ok(())
}
pub async fn run(pool: PgPool) {
    loop {
        let _ = sqlx::query("delete from command_keys where expires<=$1")
            .bind(now())
            .execute(&pool)
            .await;
        let _ = sqlx::query("delete from sessions where expires<$1")
            .bind(now())
            .execute(&pool)
            .await;
        let _=sqlx::query("update tasks set args='{}',state=case when state='queued' then 'expired' else 'unknown' end
          where release is null and state in ('queued','sent') and deadline<=$1").bind(now()).execute(&pool).await;
        let _=sqlx::query("update upgrades u set state='stalled' from tasks t where u.task=t.id and u.state='running'
          and t.deadline<$1").bind(now()-setting("UPGRADE_TIMEOUT",300)).execute(&pool).await;
        let _=sqlx::query("update tasks set args='{}',result=null where created<$1 and state not in ('queued','sent') and release is null and (result is
             not null or args<>'{}')")
.bind(now()-setting("RESULT_TTL",3600)).execute(&pool).await;
        let _ = sqlx::query("delete from metric_1h where hour<$1")
            .bind(now() - setting("ARCHIVE_DAYS", 365) * 86400)
            .execute(&pool)
            .await;
        let _=sqlx::query("update tasks set args='{}',result=null,state=case when state='queued' then 'expired' else state end where op like 'file_%' and deadline<=$1 and (args<>'{}' or result is not null)").bind(now()).execute(&pool).await;
        let _ = sqlx::query("delete from file_transfers where expires<$1")
            .bind(now() - 86400)
            .execute(&pool)
            .await;
        if env::var("MONITOR_URL").is_ok_and(|s| !s.is_empty()) {
            if let Ok(hosts)=sqlx::query("select * from hosts where secret is not null or revoked order by (rev<>synced) desc").fetch_all(&pool).await{for h in &hosts{if sync(&pool,h).await.is_err(){eprintln!("monitor sync pending")}}}
            if crate::delivery::mail(&pool).await.is_err() {
                eprintln!("notification pending")
            }
        }
        tokio::time::sleep(Duration::from_secs(setting("SYNC_SECONDS", 120) as u64)).await
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn catchup() {
        let mut data=(0..72).map(|i|json!({"at":300*i,"source":"host","n":2,"total":6,"peak":5,"failed":0,"bytes":10})).collect::<Vec<_>>();
        let mut map = aggregate(&data).unwrap();
        assert_eq!(map.len(), 6);
        map.extend(aggregate(&data).unwrap());
        assert_eq!(
            map.values()
                .map(|v| v["bytes"].as_i64().unwrap())
                .sum::<i64>(),
            720
        );
        data[0]["bytes"] = json!(20);
        map.extend(aggregate(&data).unwrap());
        assert_eq!(map[&("host".into(), 0)]["bytes"], 130);
    }
}
