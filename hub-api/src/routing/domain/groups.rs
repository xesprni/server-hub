use super::*;
const ZONES: [(&str, &[&str]); 6] = [
    ("HK", &["hk", "hkg", "hong kong", "hongkong", "香港", "🇭🇰"]),
    (
        "TW",
        &[
            "tw", "twn", "taiwan", "taipei", "台湾", "台灣", "臺灣", "台北", "🇹🇼",
        ],
    ),
    (
        "JP",
        &["jp", "jpn", "tokyo", "japan", "日本", "东京", "東京", "🇯🇵"],
    ),
    ("SG", &["sg", "sgp", "singapore", "新加坡", "狮城", "🇸🇬"]),
    (
        "KR",
        &["kr", "kor", "korea", "seoul", "韩国", "韓國", "首尔", "🇰🇷"],
    ),
    (
        "US",
        &[
            "us",
            "usa",
            "united states",
            "united-states",
            "seattle",
            "chicago",
            "美国",
            "美國",
            "🇺🇸",
        ],
    ),
];
fn in_region(value: &str, labels: &[&str]) -> bool {
    let lower = value.to_lowercase();
    labels.iter().any(|label| {
        if label.is_ascii() && label.len() <= 3 {
            lower
                .split(|c: char| !c.is_ascii_alphabetic())
                .any(|s| s == *label)
        } else {
            lower.contains(label)
        }
    })
}
pub(super) fn region(name: &str) -> &'static str {
    ZONES
        .iter()
        .find(|(_, terms)| in_region(name, terms))
        .map_or("Other", |(id, _)| id)
}
pub(super) fn scoped(id: i64, name: &str) -> String {
    if id > 0 && policy_name(name) {
        format!("S{id}-{name}")
    } else {
        name.to_owned()
    }
}
fn region_groups(names: &[String], spec: &Spec) -> Vec<(String, String, Vec<String>)> {
    let mut groups = vec![];
    for region in REGIONS {
        let mut selected = names
            .iter()
            .filter(|name| {
                let matches = ZONES
                    .iter()
                    .filter(|(_, terms)| in_region(name, terms))
                    .map(|(key, _)| *key)
                    .collect::<Vec<_>>();
                *region == "All"
                    || (*region == "Other" && matches.is_empty())
                    || matches.contains(region)
            })
            .cloned()
            .collect::<Vec<_>>();
        if selected.is_empty() {
            selected.push("REJECT".into());
        }
        let auto =
            spec.mode == "fallback" || spec.mode == "hybrid" && !matches!(*region, "Other" | "All");
        let paired = auto && spec.client == "shadowrocket" && spec.mode == "hybrid";
        if paired {
            groups.push((
                format!("{region}-Auto"),
                "fallback".into(),
                selected.clone(),
            ));
        }
        groups.push((
            region.to_string(),
            if auto && !paired {
                "fallback"
            } else {
                "select"
            }
            .into(),
            selected,
        ));
    }
    groups
}
pub(super) fn selectors(names: &[String], spec: &Spec) -> Vec<(String, String, Vec<String>)> {
    let mut groups = region_groups(names, spec);
    let exits = groups
        .iter()
        .map(|(name, _, _)| name.clone())
        .collect::<Vec<_>>();
    let mut sources = vec![0];
    if spec.policy.is_none() {
        sources.extend(spec.sources.iter().map(|s| s.id));
    }
    for source in sources {
        for name in spec.policies() {
            let default = spec
                .profile()
                .defaults
                .get(name)
                .map(String::as_str)
                .unwrap_or(if name == "Default" { "All" } else { "Default" });
            let chosen = spec
                .targets
                .get(name)
                .map(String::as_str)
                .unwrap_or(default);
            let mut values = vec![scoped(source, chosen)];
            for item in exits
                .iter()
                .cloned()
                .chain(["DIRECT".into(), "REJECT".into()])
            {
                if !values.contains(&item) {
                    values.push(item);
                }
            }
            groups.push((scoped(source, name), "select".into(), values));
        }
    }
    if spec.client == "mihomo" {
        groups.push((
            "Advertising".into(),
            "select".into(),
            if spec.ad_block {
                vec!["REJECT".into(), "PASS".into()]
            } else {
                vec!["PASS".into(), "REJECT".into()]
            },
        ));
    }
    groups
}
