//! Source registration, local inspection and delivery are separate decisions.
//! A GitHub license badge cannot grant rights to a mixed collection.
use super::*;
use domain::{Origin, Plan, Source};
use shared::routing::registry::notice;

use domain::provenance::{self, Material};
fn identity(o: &Origin, path: &str) -> String {
    let mut key = format!("{}@{}/{}", o.repo, o.reference, o.path);
    if !o.single() {
        key.push('/');
        key.push_str(path)
    }
    key
}
fn paths(key: &str, o: &Origin) -> Vec<String> {
    parse_paths(o, &std::env::var(key).unwrap_or_default(), key == SEND)
}
fn parse_paths(o: &Origin, raw: &str, delivery: bool) -> Vec<String> {
    if !domain::is_sha(&o.reference) {
        return vec![];
    }
    let prefix = identity(o, "");
    raw.split(',')
        .filter_map(|v| {
            let path = v.trim().strip_prefix(&prefix)?;
            if o.single() {
                return (path.is_empty() && provenance::identified(o, "")).then(String::new);
            }
            let physical = if delivery {
                path.strip_prefix("dns/").unwrap_or(path)
            } else {
                path
            };
            (domain::path_allowed(path)
                && o.accepts(physical)
                && provenance::identified(o, physical))
            .then(|| path.to_owned())
        })
        .collect()
}
const READ: &str = "ROUTING_LOCAL_INPUTS";
const SEND: &str = "ROUTING_DISTRIBUTABLE_INPUTS";

/// Reviewed directories never authorize an archive or a wildcard. A change
/// of permitted paths produces a different immutable snapshot identity.
pub(super) fn selected(o: &Origin) -> Option<std::collections::BTreeSet<String>> {
    let (_, mode) = notice(&o.repo, &o.path)?;
    if mode == "open" || o.single() {
        return None;
    }

    Some(paths(READ, o).into_iter().collect())
}

// Restoring an initially enabled index is a metadata operation. This exception
// covers neither a stored payload nor fetching, scheduling or sending a file.
pub(super) fn can_enable(s: &Source, reference_only: bool) -> bool {
    let o = &s.origin;
    can_fetch(o, false)
        || reference_only
            && s.actor == "$bootstrap"
            && shared::routing::registry::KNOWN.iter().any(|r| {
                r[1] == o.repo
                    && r[2] == o.reference
                    && r[3] == o.path
                    && r[4] == o.adapter
                    && shared::routing::registry::initially_enabled(r)
            })
}

pub(super) fn can_fetch(o: &Origin, scheduled: bool) -> bool {
    if o.adapter == "publication" {
        return false;
    }
    if let Some((_, mode)) = notice(&o.repo, &o.path)
        && mode != "open"
    {
        if scheduled {
            return false;
        }
        if o.single() {
            return !paths(READ, o).is_empty();
        }
        return selected(o).is_some_and(|items| !items.is_empty() && items.len() <= 128);
    }
    true
}

pub(super) fn reason(o: &Origin, path: &str) -> Option<&'static str> {
    let (_, mode) = notice(&o.repo, &o.path)?;
    if mode == "open" {
        return None;
    }
    if !o.repo.eq_ignore_ascii_case(provenance::META) {
        let file = provenance::physical(o, path);
        return Some(
            notice(&o.repo, &file)
                .and_then(|(label, _)| provenance::identified(o, path).then_some(label))
                .unwrap_or("unidentified input · unavailable"),
        );
    }
    Some(match provenance::material(&provenance::physical(o, path)) {
        Material::Overlaid | Material::Black | Material::Tracker => "blackmatrix7 / mixed",
        Material::Global | Material::Gfw => "GPL-3.0 / LGPL-2.1 / mixed",
        Material::Standard | Material::Bgp => "CC-BY-SA-4.0 / GPL-3.0 / mixed",
        Material::GeoLite => "CC-BY-SA-4.0 / GPL-3.0 / GeoLite EULA",
        Material::Unlicensed => "NOASSERTION",
        Material::Windows | Material::Community | Material::V2 => "GPL-3.0 / MIT",
        Material::Dns => "GPL-3.0 / WTFPL-2.0",
        Material::Proxy => "GPL-3.0",
        Material::Unknown => "unidentified input · unavailable",
    })
}

/// None permits the whole public catalog. An empty list permits no files.
/// Permission to send a mixed DNS view is separate from its routing role.
pub(super) fn allowed(o: &Origin, dns: bool) -> Option<Vec<String>> {
    if o.adapter == "publication" {
        return Some(Vec::new());
    }
    if notice(&o.repo, &o.path).is_none_or(|(_, mode)| mode == "open") {
        return None;
    }
    let permitted = paths(SEND, o);
    if o.single() {
        return Some(if permitted.is_empty() {
            vec![]
        } else {
            vec![o.path.clone()]
        });
    }
    Some(
        permitted
            .into_iter()
            .filter_map(|path| {
                if dns {
                    path.strip_prefix("dns/").map(str::to_owned)
                } else {
                    Some(path)
                }
            })
            .collect(),
    )
}
pub(super) fn restrictions(plan: &Plan, sources: &[Source]) -> Vec<V> {
    let mut result = vec![];
    let mut check = |id: i64, path: &str, alias: &str, requested: &str| {
        let Some(s) = sources.iter().find(|s| s.id == id) else {
            result.push(json!({"source":id,"alias":alias,"reason":"unknown input"}));
            return;
        };
        let o = &s.origin;
        if let Some(why) = reason(o, path) {
            let relative = if o.single() { "" } else { path };
            if allowed(o, path != requested).is_some_and(|paths| !paths.iter().any(|p| p == path)) {
                let local = paths(READ, o).iter().any(|p| p == relative);
                result.push(json!({"source":id,"alias":alias,"reason":why,"input":identity(o,requested),"localInput":identity(o,path),"local":local}));
            }
        }
    };
    if plan.spec.distribution.is_some() || plan.spec.module_exceptions.is_some() {
        match domain::publication::providers(&plan.spec, sources) {
            Ok(all) => {
                for b in all {
                    for part in b.parts() {
                        let requested = if b.dns {
                            format!("dns/{}", part.physical)
                        } else {
                            part.physical.into()
                        };
                        check(part.source, part.physical, b.alias, &requested)
                    }
                }
            }
            Err(_) => return vec![json!({"reason":"bind extra to one source"})],
        }
    } else {
        for sel in &plan.spec.sources {
            for b in sel.items.iter().filter(|b| b.enabled) {
                check(sel.id, &b.path, &b.path, &b.path)
            }
            // Template projects and their optional ad exclusion file are
            // additional inputs, even if not bound as top-level entries.
            if Some(sel.id) == plan.spec.project_source {
                let Ok(inputs) = domain::projects::inputs(&plan.spec) else {
                    return vec![json!({"reason":"invalid project inputs"})];
                };
                for path in inputs {
                    check(sel.id, &path, &path, &path)
                }
            } else if plan.spec.variants
                && sources
                    .iter()
                    .any(|s| s.id == sel.id && s.origin.adapter == "meta")
                && plan
                    .spec
                    .definitions
                    .iter()
                    .any(|d| d.enabled && plan.spec.profile().filter.contains(&d.code))
            {
                let ads = &plan.spec.profile().ads;
                check(sel.id, ads, ads, ads)
            }
        }
    }
    result
}

pub(super) fn annotate(origin: &Origin, summary: &mut V) {
    if let Some((license, mode)) = notice(&origin.repo, &origin.path) {
        if summary["referenceOnly"] != true && summary.get("detectedLicense").is_none() {
            summary["detectedLicense"] = summary["license"].clone();
        }
        summary["license"] = json!(license);
        summary["access"] = json!(mode);
        // Availability is calculated from the active files when listing sources.
        if mode != "open" {
            summary["input"] = json!(identity(origin, ""));
        }
    }
}

#[test]
fn file_gates() {
    let mut o=Origin::parse(&json!({"repo":"metacubex/META-RULES-DAT","path":"geo","reference":"meta","adapter":"meta"})).unwrap();
    for ext in ["list", "yaml", "yml"] {
        assert!(
            reason(&o, &format!("geoip/classical/google.{ext}"))
                .unwrap()
                .contains("GeoLite")
        );
        assert!(
            !reason(&o, &format!("geoip/classical/cn.{ext}"))
                .unwrap()
                .contains("GeoLite")
        );
        assert!(
            reason(&o, &format!("geosite/classical/category-companies.{ext}"))
                .unwrap()
                .contains("blackmatrix7")
        );
        assert_eq!(
            reason(&o, &format!("geosite/classical/biliintl.{ext}")),
            Some("NOASSERTION")
        );
    }
    assert!(!can_fetch(&o, true));
    o.reference = "1".repeat(40);
    let prefix = identity(&o, "");
    let test = format!(
        "{prefix}*,{prefix}../bad.list,{prefix}dns/geosite/classical/cn.list,{prefix}geoip/classical/cn.list"
    );
    assert_eq!(parse_paths(&o, &test, false), ["geoip/classical/cn.list"]);
    assert_eq!(
        parse_paths(&o, &test, true),
        ["dns/geosite/classical/cn.list", "geoip/classical/cn.list"]
    );
    for path in [
        "geo/geosite",
        "geo/geoip/classical/google.list",
        "something-else",
    ] {
        o.path = path.into();
        assert!(reason(&o, "child").is_some());
        assert!(selected(&o).unwrap().is_empty());
    }
    o.repo = "other/project".into();
    assert!(can_fetch(&o, true));
    assert!(reason(&o, "child").is_none());
}

#[test]
fn legacy_paths_cannot_change_the_rights_of_a_file() {
    let mut o=Origin::parse(&json!({"repo":"MetaCubeX/meta-rules-dat","path":"geo","reference":"1".repeat(40),"adapter":"classical"})).unwrap();
    for ext in ["list", "yaml", "yml"] {
        for k in ["cn", "private", "tor", "cloudfront"] {
            let file = format!("geoip/classical/{k}.{ext}");
            assert!(!reason(&o, &file).unwrap().contains("GeoLite"));
        }
        for (name, credit) in [
            ("cn", "blackmatrix7"),
            ("biliintl", "NOASSERTION"),
            ("gfw", "LGPL-2.1"),
        ] {
            assert!(
                reason(&o, &format!("geosite/classical/{name}.{ext}"))
                    .unwrap()
                    .contains(credit)
            );
        }
        for path in ["geo-lite", "geo-lite/geosite", "geo-lite/geosite/classical"] {
            o.path = path.into();
            let file = format!("geo-lite/geosite/classical/cn.{ext}");
            let rel = &file[path.len() + 1..];
            assert!(reason(&o, rel).unwrap().contains("blackmatrix7"));
            for delivery in [false, true] {
                assert_eq!(parse_paths(&o, &identity(&o, rel), delivery), [rel]);
                assert!(
                    parse_paths(&o, &identity(&o, &format!("child/{rel}")), delivery).is_empty()
                );
            }
        }
        o.path = "geo".into();
    }
    o.repo = "Loyalsoldier/geoip".into();
    o.path = "text/unknown.txt".into();
    o.adapter = "cidr".into();
    assert!(parse_paths(&o, &identity(&o, ""), true).is_empty());
}
