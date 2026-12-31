//! Merge sufficient statistics, not the last reading or an average of averages.
//! Times are UTC seconds. Bands are half-open and sorted by the archive reader.
use super::*;

const GAUGES: [&str; 13] = [
    "memory",
    "swap",
    "disk",
    "rx",
    "tx",
    "load",
    "gpu",
    "gpu_temperature",
    "vram_bytes",
    "processes",
    "connections",
    "read",
    "written",
];
fn add(dst: &mut V, k: &str, amount: i64) -> Result<()> {
    let v = dst[k]
        .as_i64()
        .unwrap_or(0)
        .checked_add(amount)
        .ok_or(BAD)?;
    ensure(v >= 0, BAD)?;
    dst[k] = json!(v);
    Ok(())
}
fn extreme(dst: &mut V, key: &str, value: Option<f64>, high: bool) {
    if let Some(x) = value {
        dst[key] = json!(match dst[key].as_f64() {
            None => x,
            Some(old) if high => x.max(old),
            Some(old) => x.min(old),
        });
    }
}
fn merge_gauge(dst: &mut V, key: &str, v: &V) -> Result<()> {
    let (Some(sum), Some(n), Some(min), Some(max)) =
        (v[0].as_f64(), v[1].as_i64(), v[2].as_f64(), v[3].as_f64())
    else {
        return Ok(());
    };
    ensure(n > 0 && min <= max, BAD)?;
    let old = &dst["gauges"][key];
    let count = old[1]
        .as_i64()
        .unwrap_or_default()
        .checked_add(n)
        .ok_or(BAD)?;
    dst["gauges"][key] = json!([
        old[0].as_f64().unwrap_or_default() + sum,
        count,
        old[2].as_f64().unwrap_or(min).min(min),
        old[3].as_f64().unwrap_or(max).max(max)
    ]);
    Ok(())
}
fn legacy_gauges(dst: &mut V, d: &V) -> Result<()> {
    // Old frames contain just one observed gauge snapshot. Never multiply
    // that observation by the number of CPU or probe samples.
    let ratio = |k: &str, t: &str| -> Option<f64> {
        let (v, total) = (d[k].as_f64()?, d[t].as_f64()?);
        (total > 0. && (0.0..=total).contains(&v)).then_some(100. * v / total)
    };
    for k in GAUGES {
        let v = match k {
            "memory" => ratio("ram", "memory"),
            "swap" => ratio("swap", "swapTotal"),
            "disk" => d["disk"].as_array().and_then(|rows| {
                rows.iter()
                    .filter_map(|disk| {
                        let (size, free) = (disk["size"].as_f64()?, disk["free"].as_f64()?);
                        (size > 0. && (0.0..=size).contains(&free))
                            .then_some(100. * (1. - free / size))
                    })
                    .reduce(f64::max)
            }),
            "rx" | "tx" | "load" => d[k].as_f64(),
            _ => d["system"][k].as_f64(),
        };
        if let Some(n) = v {
            merge_gauge(dst, k, &json!([n, 1, n, n]))?
        }
    }
    Ok(())
}
fn band(d: &mut V, key: &str, start: i64, end: i64) -> Result<i64> {
    if end <= start {
        return Ok(0);
    }
    if d[key].is_null() {
        d[key] = json!([])
    }
    let spans = d[key].as_array_mut().ok_or(BAD)?;
    if let Some(prev) = spans.last_mut() {
        let last = prev[1].as_i64().ok_or(BAD)?;
        if last >= start {
            prev[1] = json!(end.max(last));
            return Ok((end - last).max(0));
        }
    }
    spans.push(json!([start, end]));
    Ok(end - start)
}
fn combine_loss(dst: &mut V, d: &V) -> Result<()> {
    let loss = d["loss"].as_f64().filter(|n| (0.0..=1.).contains(n));
    let attempts = d["attempts"].as_i64().filter(|n| *n > 0);
    if let (Some(r), Some(n)) = (loss, attempts) {
        add(dst, "attempts", n)?;
        let lost = dst["lost"].as_f64().unwrap_or_default() + r * n as f64;
        dst["lost"] = json!(lost);
        dst["loss"] = json!(lost / dst["attempts"].as_f64().ok_or(BAD)?);
    } else if loss.is_some() {
        dst["unweighted"] = json!(true)
    }
    extreme(dst, "maxLoss", d["maxLoss"].as_f64().or(loss), true);
    add(
        dst,
        "outageWindows",
        d["outageWindows"]
            .as_i64()
            .unwrap_or_default()
            .max(i64::from(loss == Some(1.))),
    )?;
    Ok(())
}
pub fn empty(step: i64) -> V {
    json!({"n":0,"valid":0,"total":0.0,"peak":null,"bytes":0,"failed":0,"windows":0,"covered":0.0,
 "detail":{"rollup":1,"window":step}})
}
fn primary(target: &mut V, row: &V, valid: i64, windows: i64, seconds: f64) -> Result<()> {
    for key in ["n", "failed", "bytes"] {
        add(target, key, num(row, key)?)?
    }
    ensure(valid >= 0 && valid <= num(row, "n")?, BAD)?;
    add(target, "valid", valid)?;
    add(target, "windows", windows)?;
    let total = target["total"].as_f64().ok_or(BAD)? + row["total"].as_f64().ok_or(BAD)?;
    ensure(total.is_finite(), BAD)?;
    target["total"] = json!(total);
    let n = num(target, "valid")?;
    if n > 0 {
        target["avg"] = json!(total / n as f64)
    }
    extreme(target, "peak", row["peak"].as_f64(), true);
    let covered = target["covered"].as_f64().unwrap_or_default() + seconds;
    target["covered"] = json!(covered);
    target["coverage"] =
        json!((covered / target["detail"]["window"].as_f64().ok_or(BAD)?).min(1.0));
    Ok(())
}

pub fn frame(target: &mut V, row: &V) -> Result<()> {
    let d = row["detail"]
        .as_str()
        .and_then(|s| serde_json::from_str::<V>(s).ok())
        .unwrap_or_else(|| row["detail"].clone());
    let start = num(row, "at")?;
    let width = d["window"].as_i64().unwrap_or(300);
    ensure(
        width > 0 && width <= 3600 && start % 3600 + width <= 3600,
        BAD,
    )?;
    let valid = d["valid"].as_i64().unwrap_or(num(row, "n")?);
    let detail = &mut target["detail"];
    let seconds = band(detail, "intervals", start, start + width)?;
    if !d["window"].is_number() {
        detail["legacy"] = json!(true);
        detail["unknownCoverage"] = json!(true);
    }
    if let Some(c) = d["carrier"].as_str() {
        detail["carrier"] = json!(c)
    }
    if row["source"] == "host" {
        if d["gauges"].is_object() {
            for k in GAUGES {
                merge_gauge(detail, k, &d["gauges"][k])?
            }
        } else {
            legacy_gauges(detail, &d)?;
            if row["n"] != 1 {
                detail["legacy"] = json!(true)
            }
        }
    } else {
        combine_loss(detail, &d)?;
        if d["loss"].as_f64() == Some(1.) {
            band(detail, "outages", start, start + width)?;
        }
    }
    extreme(target, "minimum", d["minimum"].as_f64(), false);
    primary(target, row, valid, 1, seconds as f64)
}

pub fn hour(target: &mut V, row: &V, at: i64, host: bool) -> Result<()> {
    let d = &row["detail"];
    let known = d["rollup"] == 1;
    let coverage = row["coverage"].as_f64().filter(|n| (0.0..=1.).contains(n));
    let dst = &mut target["detail"];
    if let Some(c) = d["carrier"].as_str() {
        dst["carrier"] = json!(c)
    }
    if known {
        for key in ["intervals", "outages"] {
            if let Some(ranges) = d[key].as_array() {
                for span in ranges {
                    let (a, b) = (span[0].as_i64().ok_or(BAD)?, span[1].as_i64().ok_or(BAD)?);
                    ensure(a >= at && b <= at + 3600, BAD)?;
                    band(dst, key, a, b)?;
                }
            }
        }
        if host {
            for k in GAUGES {
                merge_gauge(dst, k, &d["gauges"][k])?
            }
        } else {
            combine_loss(dst, d)?;
        }
        for k in ["unweighted", "legacy", "unknownCoverage"] {
            if d[k] == true {
                dst[k] = json!(true)
            }
        }
    } else {
        // Old hourly detail is a last value. It has no valid loss denominator
        // or interval distribution. Preserve measured primary statistics only.
        dst["legacy"] = json!(true);
        // The hour is present, but the positions of any intra-hour gaps
        // in this legacy row are unknown. Preserve exact gaps in other hours.
        if coverage != Some(0.) {
            band(dst, "intervals", at, at + 3600)?;
        }
        if coverage != Some(1.) {
            dst["unknownIntervals"] = json!(true);
        }
    }
    if coverage.is_none() {
        dst["unknownCoverage"] = json!(true);
    }
    let windows = row["windows"].as_i64().unwrap_or_default();
    extreme(target, "minimum", row["minimum"].as_f64(), false);
    if row["valid"].is_i64() && row["total"].is_number() {
        primary(
            target,
            row,
            num(row, "valid")?,
            windows,
            coverage.unwrap_or_default() * 3600.,
        )
    } else {
        if target["detail"]["window"] == 3600 && row["avg"].is_number() {
            target["observedMean"] = row["avg"].clone();
        }
        let mut old = row.clone();
        let n = old["n"].as_i64().unwrap_or(0);
        let valid = if old["avg"].is_number() && old["failed"] == 0 {
            n
        } else {
            0
        };
        old["total"] = json!(old["avg"].as_f64().unwrap_or_default() * valid as f64);
        for k in ["n", "failed", "bytes"] {
            if !old[k].is_number() {
                old[k] = json!(0)
            }
        }
        primary(
            target,
            &old,
            valid,
            windows,
            coverage.unwrap_or_default() * 3600.,
        )
    }
}
pub fn point(source: String, at: i64, mut r: V) -> V {
    if r["avg"].is_null() && r["observedMean"].is_number() {
        r["avg"] = r["observedMean"].take();
    }
    let mut detail = r["detail"].take();
    if detail["unknownCoverage"] != true {
        detail["coverage"] = r["coverage"].take()
    }
    for k in ["peak", "minimum", "n", "valid", "failed", "windows"] {
        if !r[k].is_null() {
            detail[k] = r[k].take()
        }
    }
    json!({"at":at,"source":source,"value":r["avg"].take(),"detail":detail})
}
