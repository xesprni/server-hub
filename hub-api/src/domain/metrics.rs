use super::*;
use std::collections::BTreeMap;
pub fn validate_rule(v: &V) -> Result<()> {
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
    if v.get("muteUntil").is_some() {
        ensure(num(v, "muteUntil")? <= 4_102_444_800, BAD)?;
    }
    if let Some(value) = v.get("recovery") {
        ensure(value.is_boolean(), BAD)?;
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

pub fn aggregate(values: &[V]) -> Result<BTreeMap<(String, i64), V>> {
    let mut hours = BTreeMap::new();
    accumulate(&mut hours, values)?;
    Ok(hours)
}
pub fn accumulate(hours: &mut BTreeMap<(String, i64), V>, values: &[V]) -> Result<()> {
    for row in values {
        let hour = num(row, "at")? / 3600 * 3600;
        let e = hours
            .entry((key(row, "source")?.to_string(), hour))
            .or_insert(
                json!({"n":0,"valid":0,"total":0.0,"peak":null,"bytes":0,"failed":0,"windows":0}),
            );
        for k in ["n", "failed", "bytes"] {
            e[k] = json!(num(e, k)?.checked_add(num(row, k)?).ok_or(BAD)?)
        }
        e["windows"] = json!(num(e, "windows")? + 1);
        let details = row["detail"]
            .as_str()
            .and_then(|s| serde_json::from_str::<V>(s).ok())
            .unwrap_or(V::Null);
        // Auxiliary gauges are the last observed sample in the hour, not averages.
        if details.is_object() {
            e["detail"] = details.clone();
            e["detail"]["window"] = json!(3600);
        }
        let valid = num(e, "valid")?
            .checked_add(details["valid"].as_i64().unwrap_or(num(row, "n")?))
            .ok_or(BAD)?;
        e["valid"] = json!(valid);
        let seconds = details["window"].as_u64().unwrap_or(300).min(3600);
        e["coverage"] =
            json!((e["coverage"].as_f64().unwrap_or(0.) + seconds as f64 / 3600.).min(1.));
        e["total"] = json!(e["total"].as_f64().unwrap_or(0.) + row["total"].as_f64().ok_or(BAD)?);
        if row["peak"].is_number() {
            e["peak"] = json!(
                e["peak"]
                    .as_f64()
                    .unwrap_or(0.)
                    .max(row["peak"].as_f64().ok_or(BAD)?)
            );
        }
        if valid > 0 {
            e["avg"] = json!(e["total"].as_f64().unwrap_or(0.) / valid as f64)
        }
    }
    Ok(())
}

pub fn summarize(source: &str, from: i64, until: i64, rows: V) -> Result<V> {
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
        "coverage":covered/(arr.len().max(1) as f64),"bytes":bytes,"samples":n,"failed":failed,
        "success":if n>0{Some((n-failed) as f64/n as f64)}else{None},"rows":rows}),
    )
}

pub fn validate_asset(asset: &V) -> Result<()> {
    ensure(
        asset.is_object()
            && asset.as_object().is_some_and(|obj| {
                obj.keys().all(|k| {
                    matches!(
                        k.as_str(),
                        "region"
                            | "lat"
                            | "lon"
                            | "tags"
                            | "price"
                            | "currency"
                            | "cycle"
                            | "expires"
                            | "lead"
                    )
                })
            }),
        BAD,
    )?;
    let region = asset["region"].as_str().ok_or(BAD)?;
    ensure(
        region.chars().count() <= 40 && !region.chars().any(char::is_control),
        BAD,
    )?;
    if !region.is_empty() {
        for (key, bound) in [("lat", 90.), ("lon", 180.)] {
            ensure(asset[key].as_f64().is_some_and(|n| n.abs() <= bound), BAD)?;
        }
    } else {
        ensure(asset["lat"].is_null() && asset["lon"].is_null(), BAD)?;
    }
    let tags = asset["tags"].as_array().ok_or(BAD)?;
    ensure(
        tags.len() <= 12
            && tags.iter().all(|s| {
                s.as_str().is_some_and(|v| {
                    !v.trim().is_empty()
                        && v.chars().count() <= 20
                        && !v.chars().any(char::is_control)
                })
            }),
        BAD,
    )?;
    ensure(
        asset["price"]
            .as_f64()
            .is_some_and(|n| (0.0..=1e10).contains(&n))
            && matches!(
                asset["currency"].as_str(),
                Some("USD" | "CNY" | "HKD" | "EUR" | "JPY" | "GBP" | "TWD")
            )
            && matches!(
                asset["cycle"].as_str(),
                Some("month" | "quarter" | "year" | "once" | "day")
            )
            && num(asset, "lead")? <= 365
            && num(asset, "expires")? <= 4_102_444_800,
        BAD,
    )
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
