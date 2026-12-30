use crate::archive::worker;
use hub_api::*;

pub async fn recent(host: &str, from: i64, until: i64, source: Option<&str>) -> Result<Vec<V>> {
    ensure(until - from <= 32 * 86400, BAD)?;
    let mut result = Vec::new();
    loop {
        let page = worker(
            "history",
            &json!({"host":host,"source":source,"from":from,"until":until,"offset":result.len()}),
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
pub async fn summary(db: Db<'_>, host: &str, source: &str, from: i64, until: i64) -> Result<V> {
    ensure(
        from % 3600 == 0 && until % 3600 == 0 && until <= now() / 3600 * 3600,
        BAD,
    )?;
    let rows=rows(sqlx::query("select jsonb_build_object('at',h.t,'value',m.data->'avg','missing',m.data is null,
       'coverage',coalesce(m.data->'coverage','0'::jsonb),'bytes',m.data->'bytes','samples',m.data->'n','failed',m.data->'failed')
       from generate_series($2::bigint,$3::bigint-3600,3600) h(t)
       left join metric_1h m on m.host=$1 and m.hour=h.t and m.source=$4 order by h.t")
       .bind(host).bind(from).bind(until).bind(source),db).await?;
    let mut missing = 0;
    let mut bytes = 0_i64;
    let mut n = 0;
    let mut failed = 0;
    let mut covered = 0.;
    let arr = rows.as_array().ok_or(DOWN)?;
    for row in arr {
        if row["missing"] == true {
            missing += 1;
            continue;
        }
        bytes = bytes.checked_add(num(row, "bytes")?).ok_or(DOWN)?;
        n += num(row, "samples")?;
        failed += num(row, "failed")?;
        covered += row["coverage"].as_f64().unwrap_or(0.);
    }
    Ok(
        json!({"source":source,"from":from,"until":until,"hours":arr.len(),"missing":missing,
        "coverage":covered/(arr.len() as f64),"bytes":bytes,"samples":n,"failed":failed,
        "success":if n>0{Some((n-failed) as f64/n as f64)}else{None},"rows":rows}),
    )
}
