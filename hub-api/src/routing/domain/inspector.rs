//! Diagnostics use the ordered compiler output and the same exported member
//! order as the two renderers. A bare target has no UDP/port context.
use super::*;
use ipnet::IpNet;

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
pub fn validate(spec: &Spec) -> Result<()> {
    ensure(
        conflicts(spec, None).is_empty(),
        conflict("unresolved routing conflicts"),
    )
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
    let mut out = proxy::transition::changes(&a.spec, &b.spec);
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
                if old[i]["disabled"] != new[j]["disabled"] {
                    row["before"] = json!(old[i]["disabled"] == true);
                    row["after"] = json!(new[j]["disabled"] == true);
                }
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
                if field == "terminal" {
                    out.push(
                        json!({"field":field,"change":"edit","before":x[field],"after":y[field]}),
                    );
                    continue;
                }
                out.push(json!({"field":field,"change":if field=="policy"&&x[field]["order"]!=y[field]["order"]{"move"}else{"edit"}}))
            }
        }
    }
    out
}
pub use super::simulation::simulate;
