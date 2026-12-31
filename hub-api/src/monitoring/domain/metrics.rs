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

#[cfg(test)]
fn aggregate(values: &[V]) -> Result<BTreeMap<(String, i64), V>> {
    let mut hours = BTreeMap::new();
    accumulate(&mut hours, values)?;
    Ok(hours)
}
pub fn accumulate(hours: &mut BTreeMap<(String, i64), V>, values: &[V]) -> Result<()> {
    for row in values {
        if num(row, "n")? == 0 {
            continue;
        }
        let hour = num(row, "at")? / 3600 * 3600;
        let e = hours
            .entry((key(row, "source")?.to_string(), hour))
            .or_insert_with(|| rollup::empty(3600));
        rollup::frame(e, row)?;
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
#[cfg(test)]
mod resolution_tests {
    use super::*;
    fn sample(i: i64, n: i64, loss: f64, used: i64) -> V {
        let detail = json!({"window":300,"valid":if loss==1.0{0}else{1},"loss":loss,"attempts":n,"ram":used,"memory":100,"rx":used,"system":{"gpu":used}});
        json!({"at":i*300,"source":"probe","n":1,"failed":i64::from(loss==1.0),"bytes":0,"total":if loss==1.0{0}else{20},"peak":if loss==1.0{None}else{Some(20)},"detail":detail.to_string()})
    }
    #[test]
    fn recovery_does_not_erase_prior_outages_or_peaks() {
        let mut rows: Vec<_> = (0..11).map(|i| sample(i, 2, 1., 95)).collect();
        rows.push(sample(11, 1, 0., 20));
        let by = aggregate(&rows).unwrap();
        let r = &by[&("probe".into(), 0)];
        assert_eq!(r["detail"]["attempts"], 23);
        assert_eq!(r["detail"]["outageWindows"], 11);
        assert_eq!(r["detail"]["loss"], json!(22. / 23.));
        assert_eq!(r["detail"]["maxLoss"], 1.0);
        assert_eq!(r["coverage"], 1.);
        for row in &mut rows {
            row["source"] = json!("host")
        }
        let by = aggregate(&rows).unwrap();
        let gauges = &by[&("host".into(), 0)]["detail"]["gauges"];
        for key in ["memory", "rx", "gpu"] {
            assert_eq!(gauges[key][3], 95.);
            assert_eq!(gauges[key][0], 1065.)
        }
    }
    #[test]
    fn legacy_loss_cannot_be_weighted_without_counts() {
        let rows = vec![sample(11, 0, 0., 5), sample(12, 2, 1., 2)];
        let by = aggregate(&rows).unwrap();
        assert_eq!(by.len(), 2);
        assert!(by[&("probe".into(), 0)]["detail"]["loss"].is_null());
        assert_eq!(by[&("probe".into(), 3600)]["detail"]["loss"], 1.);
    }
}

// Only targets actually evaluated by the worker are projected. Recipients,
// credentials and the rest of the policy never enter a monitoring snapshot.
pub fn thresholds(rules: &V) -> V {
    let mut result = json!({});
    let mut set = |key: &str| {
        if let Some(max) = rules["targets"][key]["max"]
            .as_f64()
            .or_else(|| rules["max"].as_f64())
        {
            result[key] = json!(max);
        }
    };
    set("host");
    for name in ["resources", "probes"] {
        if let Some(list) = rules[name].as_array() {
            for k in list.iter().filter_map(V::as_str) {
                if name == "resources" {
                    set(&format!("resource-{k}"))
                } else {
                    set(k)
                }
            }
        }
    }
    result
}
#[test]
fn only_active_maxima_are_visible() {
    let rules = json!({"resources":["memory"],"probes":["a","b"],"max":40,"targets":{"a":{"max":0},"resource-memory":{"max":79},"resource-disk":{"max":81}}});
    assert_eq!(
        thresholds(&rules),
        json!({"host":40.0,"a":0.0,"b":40.0,"resource-memory":79.0})
    );
    assert_eq!(thresholds(&json!({})), json!({}));
}
