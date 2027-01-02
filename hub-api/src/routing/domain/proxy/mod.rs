//! Client groups are owned by the plan. Members are expanded only against
//! the current authorized subscription. No matching or probe I/O occurs here.
use super::*;
use serde::{Deserialize, Serialize};
mod client;
mod filters;
mod graph;
mod probe;
#[cfg(test)]
mod tests;
pub mod transition;
pub use filters::nodes;
pub use probe::{Probe, capabilities};
const TYPES: [&str; 4] = ["select", "url-test", "fallback", "load-balance"];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub disabled: bool,
    #[serde(
        rename = "includeAll",
        default,
        skip_serializing_if = "std::ops::Not::not"
    )]
    pub include_all: bool,
    pub id: String,
    pub name: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub members: Vec<Member>,
    #[serde(default)]
    pub probe: Probe,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(
    tag = "kind",
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    deny_unknown_fields
)]
pub enum Member {
    #[serde(rename = "node_group")]
    NodeGroup {
        #[serde(rename = "group_id")]
        group_id: i64,
    },
    Node {
        #[serde(alias = "node_id")]
        node_id: i64,
    },
    #[serde(alias = "policy_group")]
    Group {
        #[serde(alias = "group_id")]
        group_id: String,
    },
    Builtin {
        value: String,
    },
    #[serde(alias = "region_filter")]
    Filter {
        field: String,
        mode: String,
        include: Vec<String>,
        exclude: Vec<String>,
        sort: String,
    },
}
#[derive(Default, Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Resolution {
    pub depth: usize,
    pub groups: Vec<V>,
    pub errors: Vec<V>,
    pub warnings: usize,
    pub structure_valid: bool,
    pub authorized: bool,
}
impl Resolution {
    fn error(&mut self, code: &str, group: &str) {
        if self.errors.len() < 128 {
            self.errors.push(json!({"code":code,"group":group}));
        }
    }
    pub fn valid(&self) -> bool {
        self.authorized && self.errors.is_empty()
    }
}
pub fn restrict(spec: &Spec, pool: &mut Vec<V>) {
    if !spec.node_group_ids.is_empty() {
        pool.retain(|n| {
            n["group_ids"].as_array().is_some_and(|ids| {
                spec.node_group_ids
                    .iter()
                    .any(|id| ids.contains(&json!(id)))
            })
        });
    }
}
pub fn resolve(spec: &Spec, authorized: Option<&[V]>) -> Result<Resolution> {
    resolve_including(spec, authorized, &BTreeSet::new())
}

// Disabled parents participate in transition diagnostics only. The renderer
// always uses resolve(), which omits them from the generated configuration.
fn resolve_including(
    spec: &Spec,
    authorized: Option<&[V]>,
    inspect: &BTreeSet<String>,
) -> Result<Resolution> {
    let mi = spec.client == "mihomo";
    let mut out = Resolution {
        authorized: authorized.is_some(),
        ..Default::default()
    };
    let defs = spec.proxy_groups.as_deref().ok_or(BAD)?;
    let depths = graph::check(spec, defs, &mut out);
    let mut pool = filters::pool(authorized.unwrap_or_default())?;
    restrict(spec, &mut pool);
    let mut available = BTreeMap::new();
    let mut exported = BTreeSet::new();
    for n in &pool {
        let name = format!("{}-{}", key(n, "name")?, num(n, "id")?);
        exported.insert(name.to_lowercase());
        available.insert(num(n, "id")?, name);
    }
    let defaults = spec.group_defaults.clone().unwrap_or_default();
    if let Err(code) = Probe::default().effective(&defaults, mi, "url-test") {
        out.error(code, "");
    }
    let mut width = 0;
    let mut scans = 0;
    let mut unavailable = vec![];
    for g in defs {
        if g.disabled && !inspect.contains(&g.id) {
            continue;
        }
        if g.id == "Advertising" || g.name.eq_ignore_ascii_case("advertising") {
            out.error("invalid-name", &g.id);
        }
        if exported.contains(&g.name.to_lowercase()) {
            unavailable.push(("node-name-collision", g.id.as_str()));
        }
        let mut seen = BTreeSet::new();
        let mut ordered = vec![];
        let mut members = vec![];
        let probe = g
            .probe
            .effective(&defaults, mi, &g.kind)
            .unwrap_or_else(|code| {
                out.error(code, &g.id);
                V::Null
            });
        for m in &g.members {
            let mut candidates = vec![];
            match m {
                Member::Group { group_id } => {
                    if !mi && g.kind != "select" {
                        out.error("nested-automatic", &g.id);
                    }
                    if let Some(child) = defs.iter().find(|d| &d.id == group_id) {
                        candidates.push(child.name.clone());
                    }
                }
                Member::Builtin { value } => {
                    let builtin = value == "DIRECT"
                        || value == "REJECT"
                        || (mi && value == "PASS")
                        || (!mi && value == "PROXY");
                    if g.kind != "select" || !builtin {
                        out.error("unsupported-builtin", &g.id);
                    }
                    candidates.push(value.clone());
                }
                Member::NodeGroup { group_id } => {
                    ensure(*group_id > 0, BAD)?;
                    scans += pool.len();
                    ensure(scans <= 500_000, conflict("filter budget"))?;
                    for n in &pool {
                        if n["group_ids"]
                            .as_array()
                            .is_some_and(|ids| ids.contains(&json!(group_id)))
                        {
                            candidates.push(available[&num(n, "id")?].clone());
                        }
                    }
                }
                Member::Node { node_id } => {
                    if let Some(name) = available.get(node_id) {
                        candidates.push(name.clone());
                    } else if out.authorized {
                        unavailable.push(("unavailable-member", g.id.as_str()));
                    }
                }
                Member::Filter {
                    field,
                    mode,
                    include,
                    exclude,
                    sort,
                } => {
                    scans += pool.len();
                    ensure(scans <= 500_000, conflict("filter budget"))?;
                    let result = if g.include_all {
                        client::matching(&pool, m)
                    } else {
                        filters::matching(&pool, field, mode, include, exclude, sort)
                    };
                    match result {
                        Ok(nodes) => {
                            for node in nodes {
                                candidates.push(available[&num(node, "id")?].clone());
                            }
                            // Mihomo sorts AllProxies by exported name before
                            // applying include-all. Never reorder static members.
                            if mi && g.include_all {
                                candidates.sort_unstable();
                            }
                            if candidates.is_empty() && out.authorized {
                                out.warnings += 1;
                            }
                        }
                        Err(_) => out.error("invalid-filter", &g.id),
                    }
                }
            }
            let matched = candidates.len();
            candidates.retain(|s| seen.insert(s.clone()));
            width += candidates.len();
            ensure(width <= 20_000, conflict("member budget"))?;
            if out.authorized {
                members.push(json!({"matched":matched,"duplicates":matched-candidates.len(),"values":candidates}));
            }
            ordered.extend(candidates);
        }
        if g.members.is_empty() {
            out.error("empty-group", &g.id);
        } else if ordered.is_empty() && out.authorized {
            if !g.include_all {
                unavailable.push(("empty-group", g.id.as_str()));
            } else if mi {
                ordered.push(client::EMPTY.into());
            }
        }
        let mut item = json!({"id":g.id,"name":g.name,"type":g.kind,"depth":depths.get(g.id.as_str()),"probe":probe});
        client::options(g, spec, &mut item, &mut out);
        if out.authorized {
            item["members"] = json!(members);
            item["ordered"] = json!(ordered);
        }
        out.groups.push(item);
    }
    for (code, id) in unavailable {
        out.error(code, id);
    }
    out.structure_valid = out.errors.is_empty();
    Ok(out)
}
pub fn exported<'a>(spec: &'a Spec, id: &'a str) -> Result<&'a str> {
    let Some(groups) = &spec.proxy_groups else {
        return Ok(id);
    };
    if matches!(id, "DIRECT" | "REJECT" | "REJECT-NO-DROP" | "Advertising") {
        return Ok(id);
    }
    groups
        .iter()
        .find(|g| g.id == id)
        .map(|g| g.name.as_str())
        .ok_or(conflict("missing target group"))
}
pub fn rename_rules(spec: &Spec, rules: &mut [String]) -> Result<()> {
    if spec.proxy_groups.is_none() {
        return Ok(());
    }
    for line in rules {
        let tail = if line.ends_with(",no-resolve") {
            ",no-resolve"
        } else if line.ends_with(",dns-failed") {
            ",dns-failed"
        } else {
            ""
        };
        let (condition, to) = line
            .strip_suffix(tail)
            .ok_or(BAD)?
            .rsplit_once(',')
            .ok_or(BAD)?;
        *line = format!("{condition},{}{tail}", exported(spec, to)?);
    }
    Ok(())
}
pub fn config(resolution: &Resolution, mi: bool) -> Result<V> {
    ensure(resolution.valid(), CONFLICT)?;
    let mut yaml = vec![];
    let mut conf = String::from("[Proxy Group]\n");
    for g in &resolution.groups {
        let name = field(g, "name")?;
        let kind = field(g, "type")?;
        let mut row = json!({"name":name,"type":kind,"proxies":g["ordered"]});
        if mi && kind == "load-balance" {
            row["strategy"] = json!("consistent-hashing");
        }
        for k in ["lazy", "strategy"] {
            if !g["probe"][k].is_null() {
                row[k] = g["probe"][k].clone();
            }
        }
        let list = g["ordered"]
            .as_array()
            .ok_or(BAD)?
            .iter()
            .map(|s| s.as_str().ok_or(BAD))
            .collect::<Result<Vec<_>>>()?;
        conf.push_str(&format!("{name} = {kind},"));
        client::render(g, &mut row, &mut conf, &list)?;
        for k in ["url", "interval", "timeout", "tolerance"] {
            let v = &g["probe"][k];
            if !v.is_null() {
                row[k] = v.clone();
                conf.push_str(&format!(
                    ",{k}={}",
                    v.as_str()
                        .map(String::from)
                        .unwrap_or_else(|| v.to_string())
                ));
            }
        }
        conf.push('\n');
        yaml.push(row);
    }
    Ok(if mi { json!(yaml) } else { json!(conf) })
}
