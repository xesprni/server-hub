//! A provider is a consecutive run with the same routing decision. Never sort the rules themselves.
use super::*;
use std::collections::HashMap;

pub struct Batch {
    pub lineage: String,
    pub source: i64,
    pub name: String,
    pub path: String,
    pub target: String,
    pub version: String,
    pub commit: String,
    pub payload: String,
    pub reason: String,
}
#[derive(Clone)]
pub struct Segment {
    pub resolve: bool,
    pub source: i64,
    pub target: String,
    pub path: String,
    pub lines: Vec<String>,
}
#[derive(Clone)]
pub struct Compiled {
    pub published: Option<publication::Layout>,
    pub(super) bundle: Option<bundle::Bundle>,
    pub groups: Vec<Segment>,
    pub report: V,
}
impl Compiled {
    pub fn resources(&self) -> &[Segment] {
        self.bundle.as_ref().map_or(&self.groups, |b| &b.sets)
    }
}
pub(super) struct Match {
    pub(super) winner: usize,
    pub(super) origins: Vec<usize>,
}
fn local(id: i64, r: &Custom) -> Result<Batch> {
    let s = native::canonical(&r.condition(true))?;
    Ok(Batch {
        lineage: String::new(),
        source: id,
        name: String::new(),
        path: r.id.clone(),
        version: String::new(),
        commit: String::new(),
        payload: s,
        target: r.target.clone(),
        reason: String::new(),
    })
}

pub fn compile(spec: &Spec, inputs: Vec<Batch>, needle: &str) -> Result<Compiled> {
    let mut batches = vec![];
    for (id, rows) in [(-2, &spec.rules), (-1, &spec.additions)] {
        for r in rows.iter().filter(|r| r.enabled) {
            batches.push(local(id, r)?);
        }
    }
    batches.extend(inputs);
    let original_count = batches
        .iter()
        .map(|x| x.payload.lines().count())
        .sum::<usize>();
    let adaptations = adapt::apply(spec, &mut batches)?;
    let mut index = HashMap::<String, Match>::new();
    let mut ordered = vec![];
    let mut unsupported = vec![];
    let mut original = 0usize;
    let mut restricted = 0usize;
    for (pos, batch) in batches.iter().enumerate() {
        if !batch.reason.is_empty() {
            restricted += 1;
            unsupported.push(json!({"index":pos,"reason":batch.reason}));
            continue;
        }
        for raw in batch.payload.lines() {
            original += 1;
            ensure(
                original <= 350_000,
                Error(Failure::Busy, "selection exceeds rule budget"),
            )?;
            let rule = raw.to_owned();
            if spec.client == "shadowrocket" && rule.starts_with("DOMAIN-REGEX,") {
                restricted += 1;
                if unsupported.len() < 100 {
                    unsupported.push(
                        json!({"index":pos,"reason":"unverified-domain-regex","condition":rule}),
                    );
                }
            }
            if let Some(entry) = index.get_mut(&rule) {
                if entry.origins.last() != Some(&pos) {
                    entry.origins.push(pos);
                }
            } else {
                ordered.push(rule.clone());
                index.insert(
                    rule,
                    Match {
                        winner: pos,
                        origins: vec![pos],
                    },
                );
            }
        }
    }

    // IDs and file identity survive reordering. Never bind a decision to an array offset,
    // a display name or a destination shared by several distinct origins.
    let choices = batches
        .iter()
        .map(|b| hash(json!([b.source, b.lineage, b.path, b.target]).to_string()))
        .collect::<Vec<_>>();
    // An explicit choice for a more specific domain may need to precede a
    // broader, earlier match. Keep all other rows in their original order.
    if spec.policy.is_none() {
        super::overlap::resolve(spec, &mut ordered, &mut index, &batches, &choices);
    }
    let mut obsolete = spec.decisions.keys().cloned().collect::<BTreeSet<_>>();
    let mut conflicts = vec![];
    let mut unresolved = 0usize;
    let mut fingerprints = String::new();
    for condition in &ordered {
        let m = index.get_mut(condition).ok_or(DOWN)?;
        let first = &batches[m.winner];
        if first.source <= 0 && !(spec.policy.is_some() && first.path.starts_with("project:")) {
            continue;
        }
        let selected = spec
            .decisions
            .get(condition)
            .and_then(|key| m.origins.iter().copied().find(|i| choices[*i] == *key));
        if let Some(pos) = selected {
            m.winner = pos;
            obsolete.remove(condition);
        }
        if !m.origins.iter().any(|i| batches[*i].target != first.target) {
            continue;
        }
        if selected.is_none() {
            unresolved += 1;
            let keys = m.origins.iter().map(|i| &choices[*i]).collect::<Vec<_>>();
            fingerprints.push_str(&hash(json!([condition, keys]).to_string()));
        }
        if conflicts.len() < 80 {
            conflicts.push(json!({"condition":condition,"origins":m.origins,"winner":m.winner,"resolved":selected.is_some(),"targets":m.origins.iter().map(|i|&batches[*i].target).collect::<Vec<_>>()}));
        }
    }
    let proof = if unresolved > 0 {
        hash(fingerprints)
    } else {
        String::new()
    };
    if !proof.is_empty() && proof == spec.resolutions {
        unresolved = 0;
        for row in &mut conflicts {
            row["resolved"] = json!(true);
        }
    }
    unresolved += obsolete.len();
    let mut effective = vec![0usize; batches.len()];
    let mut groups: Vec<Segment> = vec![];
    let mut trace = vec![];
    let mut duplicate = 0;
    let mut previous = None;
    let mut dns = true;
    for condition in &ordered {
        let m = &index[condition];
        let winner = &batches[m.winner];
        effective[m.winner] += 1;
        if m.origins.len() > 1 {
            duplicate += 1;
        }
        if trace.len() < 50 && (needle.is_empty() || condition.contains(needle)) {
            let reason = if winner.source == -3 {
                "telemetry"
            } else if winner.source == -2 {
                "custom"
            } else if winner.source == -1 {
                "addition"
            } else if spec.decisions.contains_key(condition) {
                "explicit"
            } else {
                "priority"
            };
            trace.push(json!({"condition":condition,"target":winner.target,"winner":m.winner,"origins":m.origins,"reason":reason}));
        }
        if previous != Some(m.winner) {
            groups.push(Segment {
                resolve: false,
                source: winner.source,
                target: winner.target.clone(),
                path: winner.path.clone(),
                lines: vec![],
            });
            previous = Some(m.winner);
        }
        dns &= condition.starts_with("DOMAIN,") || condition.starts_with("DOMAIN-SUFFIX,");
        groups.last_mut().ok_or(DOWN)?.lines.push(condition.clone());
    }
    let parts=batches.iter().enumerate().map(|(i,b)|json!({
   "choice":choices[i],"index":i,"source":b.source,"name":b.name,"path":b.path,"target":b.target,"version":b.version,"commit":b.commit,
   "original":b.payload.lines().count(),"effective":effective[i],
 })).collect::<Vec<_>>();
    let valid = !groups.is_empty() && groups.len() <= 768 && restricted == 0 && unresolved == 0;
    let mut report = json!({"valid":valid,"errors":unsupported,"unsupported":restricted,"parts":parts,"trace":trace,
  "raw":original_count,"adaptations":adaptations,"original":original,"effective":ordered.len(),"duplicates":original-ordered.len(),"shared":duplicate,
  "obsolete":obsolete,"orderedDigest":hash(ordered.join("\n")),"conflicts":conflicts,"unresolved":unresolved,"proof":proof,"domain":dns,"terminal":spec.terminal,"segments":groups.len()});
    let bundle = if spec.policy.is_some() && restricted == 0 {
        let b = bundle::Bundle::build(spec, &batches)?;
        report["policy"] = b.preview(spec)?;
        Some(b)
    } else {
        None
    };
    Ok(Compiled {
        published: None,
        groups,
        report,
        bundle,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn duplicates_need_a_stable_decision() {
        let mut spec=Spec::parse(&json!({"client":"mihomo","mode":"manual","terminal":"Final","sources":[{"id":1,"items":[{"path":"a","enabled":true,"target":"Default"}]}]})).unwrap();
        let data = || {
            [("DIRECT", 1), ("REJECT", 2)]
                .map(|(target, id)| Batch {
                    lineage: String::new(),
                    source: id,
                    name: "same".into(),
                    path: "x".into(),
                    version: String::new(),
                    commit: String::new(),
                    target: target.into(),
                    payload: "DOMAIN,example.org".into(),
                    reason: String::new(),
                })
                .into()
        };
        let r = compile(&spec, data(), "").unwrap();
        assert_eq!(r.report["unresolved"], 1);
        spec.resolutions = r.report["proof"].as_str().unwrap().into();
        let r = compile(&spec, data(), "").unwrap();
        assert_eq!(r.report["valid"], true);
        assert_eq!(r.groups[0].target, "DIRECT");
        assert_eq!(r.report["trace"][0]["origins"], json!([0, 1]));
    }
}
