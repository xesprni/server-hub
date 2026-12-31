//! Opt-in projections over native files. Never replace stored bodies, digests or includes.
use super::*;
use combine::Batch;

#[derive(Default)]
pub struct Inputs {
    pub groups: BTreeMap<String, String>,
    pub meta: Option<i64>,
    pub ads: Option<String>,
}

fn inherited<'a>(root: &'a str, groups: &'a BTreeMap<String, String>) -> BTreeSet<&'a str> {
    let mut seen = BTreeSet::new();
    let mut queue = vec![root];
    while let Some(name) = queue.pop() {
        if !seen.insert(name) {
            continue;
        }
        if let Some(body) = groups.get(name) {
            for row in body.lines() {
                let mut words = row.split('#').next().unwrap_or_default().split_whitespace();
                if let Some(child) = words.next().and_then(|s| s.strip_prefix("include:"))
                    && words.all(|a| a.starts_with("@-"))
                {
                    // Project additions are untagged. Positive filters reject them.
                    queue.push(child);
                }
            }
        }
    }
    seen
}

fn extend(spec: &Spec, groups: &BTreeMap<String, String>, batch: &mut Batch) -> Result<()> {
    let paths = inherited(&batch.path, groups);
    let mut codes = BTreeSet::new();
    for d in &spec.definitions {
        if (d.code == d.path || spec.profile().inherited_members.contains(&d.code))
            && paths.contains(d.path.as_str())
        {
            codes.insert(d.code.as_str());
            if spec.profile().inherited_members.contains(&d.code) {
                codes.extend(d.members.iter().map(String::as_str));
            }
        }
    }
    let mut seen = batch
        .payload
        .lines()
        .map(String::from)
        .collect::<BTreeSet<_>>();
    for d in spec
        .definitions
        .iter()
        .filter(|d| codes.contains(d.code.as_str()))
    {
        for s in &d.extra {
            let value = native::canonical(s)?;
            if seen.insert(value.clone()) {
                if !batch.payload.ends_with('\n') {
                    batch.payload.push('\n');
                }
                batch.payload.push_str(&value);
            }
        }
    }
    Ok(())
}
pub fn project(spec: &Spec, inputs: Inputs, batches: &mut [Batch]) -> Result<V> {
    let mut changes = vec![];
    let ads = inputs
        .ads
        .as_deref()
        .unwrap_or_default()
        .lines()
        .collect::<BTreeSet<_>>();
    for b in batches.iter_mut().filter(|b| b.reason.is_empty()) {
        let before = b.payload.lines().count();
        if Some(b.source) == spec.project_source
            && spec.profile().inherit.contains(&b.path)
            && inputs.groups.contains_key(&b.path)
        {
            extend(spec, &inputs.groups, b)?;
        } else if Some(b.source) == inputs.meta && spec.profile().omit.contains_key(&b.path) {
            b.payload = b
                .payload
                .lines()
                .filter(|s| !spec.profile().omit[&b.path].iter().any(|rule| rule == s))
                .collect::<Vec<_>>()
                .join("\n");
        } else if b.source == -1 && spec.profile().filter.contains(&b.path) {
            ensure(inputs.ads.is_some(), conflict("missing ad source"))?;
            b.payload = b
                .payload
                .lines()
                .filter(|s| !ads.contains(*s) && (spec.policy.is_some() || !s.starts_with("IP-")))
                .collect::<Vec<_>>()
                .join("\n");
        }
        let after = b.payload.lines().count();
        if before != after {
            changes.push(json!({"path":b.path,"source":b.source,"before":before,"after":after}));
        }
        if after == 0 {
            b.reason = "empty".into();
        }
    }
    Ok(json!(changes))
}
