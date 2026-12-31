//! Client groups are owned by the plan. Members are expanded only against
//! the current authorized subscription. No matching or probe I/O occurs here.
use super::*;
use serde::{Deserialize, Serialize};
mod filters;
mod graph;
mod probe;
pub use filters::nodes;
pub use probe::{Probe, capabilities};
const TYPES: [&str; 4] = ["select", "url-test", "fallback", "load-balance"];

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Group {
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
    Node {
        node_id: i64,
    },
    Group {
        group_id: String,
    },
    Builtin {
        value: String,
    },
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
pub fn resolve(spec: &Spec, authorized: Option<&[V]>) -> Result<Resolution> {
    let mi = spec.client == "mihomo";
    let mut out = Resolution {
        authorized: authorized.is_some(),
        ..Default::default()
    };
    let defs = spec.proxy_groups.as_deref().ok_or(BAD)?;
    let depths = graph::check(spec, defs, &mut out);
    let pool = nodes(authorized.unwrap_or_default())?;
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
                    if g.kind != "select" || !(value == "DIRECT" || mi && value == "REJECT") {
                        out.error("unsupported-builtin", &g.id);
                    }
                    candidates.push(value.clone());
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
                    match filters::matching(&pool, field, mode, include, exclude, sort) {
                        Ok(nodes) => {
                            for node in nodes {
                                candidates.push(available[&num(node, "id")?].clone());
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
            unavailable.push(("empty-group", g.id.as_str()));
        }
        let mut item = json!({"id":g.id,"name":g.name,"type":g.kind,"depth":depths.get(g.id.as_str()),"probe":probe});
        if out.authorized {
            item["members"] = json!(members);
            item["ordered"] = json!(ordered);
        }
        out.groups.push(item);
    }
    out.structure_valid = out.errors.is_empty();
    for (code, id) in unavailable {
        out.error(code, id);
    }
    if !out.authorized {
        out.error("subscription-unavailable", "");
    }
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
        let list = g["ordered"]
            .as_array()
            .ok_or(BAD)?
            .iter()
            .map(|s| s.as_str().ok_or(BAD))
            .collect::<Result<Vec<_>>>()?;
        conf.push_str(&format!("{name} = {kind},{}", list.join(",")));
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
