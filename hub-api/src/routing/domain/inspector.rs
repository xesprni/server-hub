//! Diagnostics use the ordered compiler output and the same exported member
//! order as the two renderers. A bare target has no UDP/port context.
use super::*;
use ipnet::IpNet;
use std::net::IpAddr;

fn suffix(host: &str, tail: &str) -> bool {
    host == tail || host.strip_suffix(tail).is_some_and(|s| s.ends_with('.'))
}
fn shadows(first: &Custom, next: &Custom) -> bool {
    match first.kind.as_str() {
        "DOMAIN-SUFFIX" if matches!(next.kind.as_str(), "DOMAIN" | "DOMAIN-SUFFIX") => {
            suffix(&next.value.to_lowercase(), &first.value.to_lowercase())
        }
        "DOMAIN-KEYWORD" if next.kind.starts_with("DOMAIN") => next
            .value
            .to_lowercase()
            .contains(&first.value.to_lowercase()),
        "IP-CIDR" | "IP-CIDR6" if first.kind == next.kind => first
            .value
            .parse::<IpNet>()
            .is_ok_and(|a| next.value.parse::<IpNet>().is_ok_and(|b| a.contains(&b))),
        _ => false,
    }
}
pub fn conflicts(spec: &Spec, layout: Option<&proxy::Resolution>) -> Vec<V> {
    let mut out = vec![];
    let mut prior: Vec<&Custom> = vec![];
    for rule in spec
        .rules
        .iter()
        .chain(&spec.additions)
        .filter(|r| r.enabled)
    {
        let exact = prior
            .iter()
            .find(|e| e.kind == rule.kind && e.value.eq_ignore_ascii_case(&rule.value));
        if let Some(earlier) = exact.or_else(|| prior.iter().find(|e| shadows(e, rule))) {
            let duplicate = exact.is_some();
            out.push(json!({"kind":if duplicate{"duplicate"}else{"shadowed"},"id":rule.id,"earlier":earlier.id,"suggested_fix":if duplicate{"disable"}else{"promote"}}));
        }
        prior.push(rule)
    }
    if let Some(policy) = &spec.policy {
        for (pos, path) in policy.order.iter().enumerate() {
            if let Some((parent, _)) = path.split_once('@')
                && policy.order[..pos].iter().any(|q| q == parent)
            {
                out.push(
                    json!({"kind":"shadowed","id":path,"earlier":parent,"suggested_fix":"promote"}),
                );
            }
        }
    }
    if let Some(layout) = layout {
        for err in &layout.errors {
            out.push(json!({"kind":if err["code"]=="empty-group"{json!("empty_group")}else{err["code"].clone()},"id":err["group"],"suggested_fix":if err["code"]=="cycle"{"remove_edge"}else{"edit_group"},"path":err["path"]}));
        }
    }
    out
}
pub fn changes(a: &Plan, b: &Plan) -> Vec<V> {
    let mut out = vec![];
    let (a, b) = (json!(a), json!(b));
    for field in ["name", "enabled"] {
        if a[field] != b[field] {
            out.push(json!({"field":field,"before":a[field],"after":b[field]}))
        }
    }
    let (x, y) = (&a["spec"], &b["spec"]);
    for field in ["proxyGroups", "rules", "additions"] {
        let list = |v: &V| v[field].as_array().cloned().unwrap_or_default();
        let (old, new) = (list(x), list(y));
        for item in old.iter().chain(&new) {
            let lookup = |rows: &[V]| rows.iter().position(|r| r["id"] == item["id"]);
            let (prev, next) = (lookup(&old), lookup(&new));
            if let Some(i) = prev
                && old[i] != *item
            {
                continue;
            }
            let change = match (prev, next) {
                (Some(i), Some(j)) if old[i] != new[j] => "edit",
                (Some(i), Some(j)) if i != j => "move",
                (None, Some(_)) => "add",
                (Some(_), None) => "remove",
                _ => continue,
            };
            let mut row = json!({"field":field,"name":item.get("name").or(item.get("value")),"change":change,"from":prev,"to":next});
            if let (Some(i), Some(j)) = (prev, next) {
                let changed = [
                    "name", "type", "members", "probe", "disabled", "target", "enabled", "value",
                ]
                .into_iter()
                .filter(|key| old[i][key] != new[j][key])
                .collect::<Vec<_>>();
                row["attributes"] = json!(changed);
                for key in ["name", "target", "value", "type"] {
                    if old[i][key] != new[j][key] {
                        row["before"] = old[i][key].clone();
                        row["after"] = new[j][key].clone();
                        break;
                    }
                }
            }
            if !out.contains(&row) {
                out.push(row)
            }
        }
    }
    if let (Some(before), Some(after)) = (
        x["policy"]["order"].as_array(),
        y["policy"]["order"].as_array(),
    ) {
        for (i, item) in before.iter().enumerate() {
            if let Some(j) = after.iter().position(|it| it == item)
                && i != j
            {
                out.push(json!({"field":"upstream","name":item,"change":"move","from":i,"to":j}))
            }
        }
    }
    if let Some(fields) = y.as_object() {
        for field in fields
            .keys()
            .chain(x.as_object().into_iter().flat_map(|o| o.keys()))
            .collect::<BTreeSet<_>>()
        {
            if !matches!(field.as_str(), "proxyGroups" | "rules" | "additions")
                && x[field] != y[field]
            {
                out.push(json!({"field":field,"change":if field=="policy"&&x[field]["order"]!=y[field]["order"]{"move"}else{"edit"}}))
            }
        }
    }
    out
}
fn matches_rule(rule: &str, host: &str, ip: Option<IpAddr>) -> bool {
    let Some((kind, value)) = rule.split_once(',') else {
        return false;
    };
    match kind {
        "DOMAIN" if ip.is_none() => host == value,
        "DOMAIN-SUFFIX" if ip.is_none() => suffix(host, value),
        "DOMAIN-KEYWORD" if ip.is_none() => host.contains(value),
        "DOMAIN-REGEX" if ip.is_none() => regex::RegexBuilder::new(value)
            .size_limit(1 << 20)
            .build()
            .is_ok_and(|r| r.is_match(host)),
        "IP-CIDR" | "IP-CIDR6" | "IP6-CIDR" => ip.is_some_and(|addr| {
            value
                .trim_end_matches(",no-resolve")
                .parse::<IpNet>()
                .is_ok_and(|net| net.contains(&addr))
        }),
        _ => false,
    }
}
fn trace(layout: Option<&proxy::Resolution>, spec: &Spec, to: &str) -> Result<Vec<String>> {
    let mut path = vec![proxy::exported(spec, to)?.to_string()];
    if let Some(layout) = layout {
        for _ in 0..8 {
            let Some(row) = layout
                .groups
                .iter()
                .find(|g| g["name"] == path[path.len() - 1])
            else {
                break;
            };
            if let Some(first) = row["ordered"][0].as_str() {
                path.push(first.into());
            } else {
                break;
            }
        }
    }
    Ok(path)
}
pub fn simulate(
    spec: &Spec,
    data: &combine::Compiled,
    layout: Option<&proxy::Resolution>,
    input: &str,
) -> Result<V> {
    let host = input.trim_end_matches('.').to_ascii_lowercase();
    let ip = host.parse::<IpAddr>().ok();
    ensure(
        ip.is_some()
            || host.len() <= 253
                && host.split('.').all(|label| {
                    !label.is_empty()
                        && label.len() <= 63
                        && label
                            .bytes()
                            .all(|b| b.is_ascii_alphanumeric() || b == b'-')
                }),
        BAD,
    )?;
    let policy = &data.report["policy"];
    let locals = spec.rules.iter().filter(|r| r.enabled).count();
    let custom = locals + spec.additions.iter().filter(|r| r.enabled).count();
    let mut rules = vec![];
    if let Some(lines) = policy["rules"].as_array() {
        for (i, line) in lines.iter().enumerate() {
            let rule = line
                .as_str()
                .ok_or(DOWN)?
                .trim_end_matches(",no-resolve")
                .trim_end_matches(",dns-failed");
            let (condition, to) = rule.rsplit_once(',').ok_or(DOWN)?;
            let segment = condition
                .strip_prefix("RULE-SET,")
                .and_then(|name| {
                    policy["sets"]
                        .as_array()?
                        .iter()
                        .position(|s| s["name"] == name)
                })
                .and_then(|pos| data.resources().get(pos));
            rules.push((i, condition, to, segment));
        }
    } else {
        for (i, s) in data.resources().iter().enumerate() {
            rules.push((i, s.path.as_str(), s.target.as_str(), Some(s)))
        }
        rules.push((rules.len(), "FINAL", spec.terminal.as_str(), None))
    }
    for (pos, condition, to, segment) in rules {
        let terminal = matches!(condition, "MATCH" | "FINAL");
        let hit = if let Some(s) = segment {
            s.lines
                .iter()
                .find(|r| matches_rule(r, &host, ip))
                .map(String::as_str)
        } else {
            (terminal || matches_rule(condition, &host, ip)).then_some(condition)
        };
        if let Some(hit) = hit {
            let chain = trace(layout, spec, to)?;
            if chain.last().is_some_and(|s| s == "PASS") {
                continue;
            }
            let layer = if terminal {
                "terminal"
            } else if pos < locals {
                "local"
            } else if pos < custom {
                "addition"
            } else {
                "upstream"
            };
            let row = spec
                .rules
                .iter()
                .chain(&spec.additions)
                .filter(|r| r.enabled)
                .nth(pos);
            return Ok(
                json!({"target":host,"layer":layer,"index":pos+1,"rule":condition,"condition":hit,"id":row.map(|r|r.id.as_str()).or_else(||segment.map(|s|s.path.as_str())),"group":to,"chain":chain,"exit":chain.last()}),
            );
        }
    }
    Err(MISSING)
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn domain_and_network_boundaries() {
        assert!(matches_rule(
            "DOMAIN-SUFFIX,example.com",
            "api.example.com",
            None
        ));
        assert!(!matches_rule(
            "DOMAIN-SUFFIX,example.com",
            "notexample.com",
            None
        ));
        assert!(matches_rule(
            "IP-CIDR,192.0.2.0/24",
            "",
            Some("192.0.2.8".parse().unwrap())
        ));
        assert!(!matches_rule(
            "IP-CIDR,192.0.2.0/24",
            "",
            Some("192.0.3.8".parse().unwrap())
        ));
    }
}
