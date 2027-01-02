//! Small editable, opt-in policy definitions. Domain lists come from a verified native revision.
use super::*;
use combine::Batch;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Definition {
    pub code: String,
    pub target: String,
    #[serde(default)]
    pub enabled: bool,
    #[serde(default)]
    pub path: String,
    #[serde(default)]
    pub select: Vec<String>,
    #[serde(default)]
    pub extra: Vec<String>,
    #[serde(default)]
    pub members: Vec<String>,
}
pub fn validate(spec: &Spec) -> Result<()> {
    ensure(spec.definitions.len() <= 64, BAD)?;
    let mut keys = BTreeSet::new();
    for d in &spec.definitions {
        ensure(
            id(&d.code)
                && keys.insert(&d.code)
                && target(&d.target)
                && (d.path.is_empty() || path_allowed(&d.path))
                && d.select.len() <= 128
                && d.extra.len() <= 128
                && d.members.len() <= 32,
            BAD,
        )?;
        ensure(!d.path.is_empty() || d.select.is_empty(), BAD)?;
        for row in d.extra.iter().chain(&d.select) {
            native::canonical(row)?;
        }
    }
    if spec.definitions.iter().any(|d| d.enabled) {
        ensure(
            spec.sources
                .iter()
                .any(|s| Some(s.id) == spec.project_source),
            BAD,
        )?;
    }
    for d in &spec.definitions {
        ensure(d.members.iter().all(|m| keys.contains(m)), BAD)?;
        let mut found = BTreeSet::new();
        members(&spec.definitions, d, &mut found, &mut BTreeSet::new())?;
    }
    Ok(())
}
fn members<'a>(
    all: &'a [Definition],
    d: &'a Definition,
    found: &mut BTreeSet<&'a str>,
    stack: &mut BTreeSet<&'a str>,
) -> Result<()> {
    ensure(!stack.contains(d.code.as_str()), BAD)?;
    if !found.insert(&d.code) {
        return Ok(());
    }
    stack.insert(&d.code);
    for key in &d.members {
        members(
            all,
            all.iter().find(|e| &e.code == key).ok_or(BAD)?,
            found,
            stack,
        )?;
    }
    stack.remove(d.code.as_str());
    Ok(())
}
pub fn inputs(spec: &Spec) -> Result<Vec<String>> {
    input_files(spec, None)
}
pub fn input_files(spec: &Spec, project: Option<&str>) -> Result<Vec<String>> {
    let mut required = BTreeSet::new();
    for d in spec
        .definitions
        .iter()
        .filter(|x| x.enabled && project.is_none_or(|name| name == x.code))
    {
        members(&spec.definitions, d, &mut required, &mut BTreeSet::new())?;
    }
    Ok(spec
        .definitions
        .iter()
        .filter(|d| required.contains(d.code.as_str()) && !d.path.is_empty())
        .map(|d| d.path.clone())
        .collect::<BTreeSet<_>>()
        .into_iter()
        .collect())
}

type Payloads = BTreeMap<String, (String, String)>;
fn rows(spec: &Spec, root: &Definition, data: &Payloads) -> Result<Vec<String>> {
    let mut names = BTreeSet::new();
    members(&spec.definitions, root, &mut names, &mut BTreeSet::new())?;
    let mut output = vec![];
    let mut seen = HashSet::new();
    for entry in spec
        .definitions
        .iter()
        .filter(|d| names.contains(d.code.as_str()))
    {
        let mut items = vec![];
        if !entry.path.is_empty() {
            let (payload, _) = data.get(&entry.path).ok_or(MISSING)?;
            ensure(payload.len() <= 2 * 1024 * 1024, BAD)?;
            let mut selected = entry
                .select
                .iter()
                .map(|s| native::canonical(s))
                .collect::<Result<HashSet<_>>>()?;
            for v in payload.lines() {
                if entry.select.is_empty() || selected.remove(v) {
                    items.push(v.to_string());
                }
            }
            ensure(selected.is_empty(), conflict("project selection changed"))?;
        }
        for line in &entry.extra {
            items.push(native::canonical(line)?);
        }
        for v in items {
            ensure(output.len() < 100_000, BAD)?;
            if seen.insert(v.clone()) {
                output.push(v);
            }
        }
    }
    ensure(!output.is_empty(), BAD)?;
    Ok(output)
}

pub fn compile(spec: &Spec, source: &Source, commit: &str, data: &Payloads) -> Result<Vec<Batch>> {
    let mut batches = vec![];
    let mut size = 0;
    for d in spec.definitions.iter().filter(|x| x.enabled) {
        let lines = rows(spec, d, data)?;
        let payload = lines.join("\n");
        size += payload.len();
        ensure(size <= 8 * 1024 * 1024, BAD)?;
        batches.push(Batch {
            lineage: if spec.policy.is_some() {
                hash(
                    json!([
                        source.id,
                        source.origin.repo.to_lowercase(),
                        source.origin.path,
                        source.origin.adapter
                    ])
                    .to_string(),
                )
            } else {
                String::new()
            },
            source: -1,
            name: d.code.clone(),
            path: d.code.clone(),
            target: d.target.clone(),
            version: source.active.clone(),
            commit: commit.into(),
            payload,
            reason: String::new(),
        });
    }
    Ok(batches)
}

pub fn telemetry(spec: &Spec) -> Result<Vec<Batch>> {
    let mut out = vec![];
    for rule in &spec.profile().exceptions {
        let condition = native::canonical(&rule.condition)?;
        out.push(Batch {
            lineage: String::new(),
            source: -3,
            name: "telemetry".into(),
            path: condition.clone(),
            version: String::new(),
            commit: String::new(),
            payload: condition,
            target: rule.target.clone(),
            reason: String::new(),
        });
    }
    Ok(out)
}
