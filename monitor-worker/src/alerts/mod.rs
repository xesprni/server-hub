//! Deterministic fleet decisions. The JS adapter supplies a read snapshot and persists
//! the returned latches and events atomically. No network or storage calls here.
mod transition;
use serde_json::{Value as V, json};
use std::collections::BTreeSet;
use transition::{classify, observation, severity, transition};
#[cfg(target_arch = "wasm32")]
use worker::wasm_bindgen::prelude::*;
fn observing(host: &V, source: &str) -> bool {
    ["probes", "sources"].iter().any(|key| {
        host[key]
            .as_array()
            .is_some_and(|items| items.iter().any(|n| n == source))
    })
}
fn assigned(cfg: &V, source: &str) -> bool {
    cfg["probes"]
        .as_array()
        .is_some_and(|items| items.iter().any(|s| s == source))
}
fn online(host: &V, now: i64) -> bool {
    now - host["last"].as_i64().unwrap_or(0) <= host["rules"]["offline"].as_i64().unwrap_or(180)
}
fn rule(cfg: &V, source: &str) -> V {
    let mut result = cfg["rules"].as_object().cloned().unwrap_or_default();
    result.remove("targets");
    if let Some(overrides) = cfg["rules"]["targets"][source].as_object() {
        result.extend(overrides.clone());
    }
    V::Object(result)
}
fn event(source: &str, r: &V, kind: u32, ok: bool, level: u32, points: u32, at: i64) -> V {
    json!({"source":source,"at":at,"level":level,"points":points,"single":points==1,
 "status":classify(kind,ok,level,points),"recipient":r["recipient"].as_str().unwrap_or("default"),
 "priority":r["priority"].as_str().unwrap_or("warning"),
 "channels":if r["channels"].is_array(){r["channels"].clone()}else{json!(["webhook","telegram","smtp"])},
 "muted":r["muteUntil"].as_i64().unwrap_or(0)>at || ok&&r["recovery"]==false})
}
fn kind(source: &str) -> u32 {
    match source {
        "offline" => 1,
        "host" => 2,
        s if s.starts_with("resource-") => 2,
        s if s.starts_with("svc-") => 3,
        _ => 0,
    }
}
fn reduce(input: &V) -> Option<V> {
    let host = input["host"].as_str()?;
    let cfg = &input["cfg"];
    let at = input["at"].as_i64()?;
    let peers = input["peers"].as_array()?;
    let mut state = cfg["failures"].as_object().cloned().unwrap_or_default();
    let mut events = vec![];
    let mut quality = vec![];
    let mut cleared = vec![];
    for point in input["points"].as_array()? {
        let source = point["source"].as_str()?;
        let r = rule(cfg, source);
        let bound = if source == "offline" {
            1
        } else {
            r["failures"].as_u64().unwrap_or(3).clamp(1, 100) as u32
        };
        let prior = state.get(source).unwrap_or(&V::Null);
        let count = prior["count"]
            .as_u64()
            .or(prior.as_u64())
            .unwrap_or(0)
            .min(65535) as u32;
        let active = prior["active"].as_bool().unwrap_or(count >= bound);
        let signal = if source == "offline" {
            i32::from(point["ok"] == true)
        } else {
            observation(
                point["value"].as_f64().unwrap_or(f64::NAN),
                r["max"].as_f64().unwrap_or(f64::INFINITY),
                point.get("ok") != Some(&V::Null),
                point["ok"] != false,
            )
        };
        quality.push(signal);
        let next = transition(count, active, signal, bound);
        let raised = next & 65536 != 0;
        if next == 0 {
            state.remove(source);
        } else {
            state.insert(source.into(), json!({"count":next&65535,"active":raised}));
        }
        let pending = format!("interrupted:{source}");
        if signal == 1 {
            let local = state.remove(&pending).is_some();
            if local && !active {
                events.push(event(source, &r, 4, true, 0, 1, at))
            }
            // An unconfigured source must not resolve another observer's incident.
            if kind(source) == 0 && assigned(cfg, source) {
                for owner in peers.iter().filter(|p| {
                    p["host"] != host && assigned(p, source) && p["failures"][&pending] == true
                }) {
                    cleared.push(json!({"host":owner["host"],"marker":pending}));
                    let mut recovery = event(source, &rule(owner, source), 4, true, 0, 1, at);
                    recovery["owner"] = owner["host"].clone();
                    events.push(recovery);
                }
            }
        }
        if raised == active {
            continue;
        }
        let mut level = u32::from(raised);
        let mut points = 0;
        if source == "offline" && raised {
            for label in cfg["probes"]
                .as_array()
                .into_iter()
                .flatten()
                .filter_map(V::as_str)
            {
                let others: Vec<_> = peers
                    .iter()
                    .filter(|p| p["host"] != host && observing(p, label))
                    .collect();
                // When the last observer drops, emit one interruption for the entire group.
                if others
                    .iter()
                    .all(|p| !online(p, at) && p["failures"]["offline"]["active"] == true)
                {
                    let marker = format!("interrupted:{label}");
                    if !others.iter().any(|p| p["failures"][&marker] == true) {
                        state.insert(marker, json!(true));
                        events.push(event(
                            label,
                            &rule(cfg, label),
                            4,
                            false,
                            1,
                            1 + others.len() as u32,
                            at,
                        ))
                    }
                }
            }
        } else if kind(source) == 0 {
            let mut regions = BTreeSet::new();
            if raised {
                regions.insert(cfg["region"].as_str().unwrap_or(host));
            }
            points = 1;
            for p in peers
                .iter()
                .filter(|p| p["host"] != host && observing(p, source))
            {
                points += 1;
                if raised && online(p, at) && p["failures"][source]["active"] == true {
                    regions.insert(p["region"].as_str().or(p["host"].as_str())?);
                }
            }
            level = severity(regions.len() as u32);
        }
        events.push(event(source, &r, kind(source), !raised, level, points, at));
    }
    Some(json!({"events":events,"failures":state,"quality":quality,"cleared":cleared}))
}
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn evaluate(snapshot: &str) -> Option<String> {
    reduce(&serde_json::from_str(snapshot).ok()?).map(|v| v.to_string())
}
#[cfg_attr(target_arch = "wasm32", wasm_bindgen)]
pub fn delivery_status(http: i32, attempts: u32, max: u32) -> i32 {
    if (200..300).contains(&http) {
        1
    } else if http < 0 || attempts >= max.clamp(1, 20) {
        -1
    } else {
        0
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn first_peer_returns() {
        let mut input = json!({"host":"A","at":500,"cfg":{"probes":["dns"]},"peers":[{"host":"B","probes":["dns"],"failures":{"interrupted:dns":true},"rules":{"recipient":"ops"}}],"points":[{"source":"dns","value":1}]});
        let result = reduce(&input).unwrap();
        assert_eq!(result["events"][0]["owner"], "B");
        assert_eq!(result["events"][0]["recipient"], "ops");
        assert_eq!(result["cleared"][0]["marker"], "interrupted:dns");
        input["cfg"]["probes"] = json!([]);
        assert_eq!(reduce(&input).unwrap()["events"], json!([]));
    }
    #[test]
    fn fleet() {
        let mut v = json!({"host":"lab","at":300,"points":[{"source":"site","ok":false}],"cfg":{"region":"a","rules":{"failures":1}},"peers":[{"host":"b","region":"b","last":300,"sources":["site"],"failures":{"site":{"active":true}}}]});
        assert_eq!(reduce(&v).unwrap()["events"][0]["status"], "multi");
        v["peers"][0]["last"] = json!(3);
        assert_eq!(reduce(&v).unwrap()["events"][0]["status"], "regional");
        v["cfg"]["failures"] = reduce(&v).unwrap()["failures"].clone();
        assert!(reduce(&v).unwrap()["events"].as_array().unwrap().is_empty());
        v["points"][0] = json!({"source":"site","value":10});
        assert_eq!(reduce(&v).unwrap()["events"][0]["status"], "recovered");
        assert!(evaluate("bad").is_none());
        assert_eq!(delivery_status(503, 8, 8), -1);
        assert_eq!(delivery_status(204, 1, 8), 1)
    }
}
