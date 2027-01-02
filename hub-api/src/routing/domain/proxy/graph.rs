use super::*;
fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.trim() == name
        && name.chars().count() <= 64
        && name
            .chars()
            .all(|c| c.is_alphanumeric() || " _-·.".contains(c))
        && !matches!(
            name.to_ascii_uppercase().as_str(),
            "DIRECT"
                | "REJECT"
                | "PASS"
                | "REJECT-DROP"
                | "REJECT-NO-DROP"
                | "GLOBAL"
                | "COMPATIBLE"
                | "PROXY"
                | "MATCH"
                | "FINAL"
        )
}
fn depth<'a>(
    id: &'a str,
    all: &BTreeMap<&'a str, &'a Group>,
    trail: &mut Vec<&'a str>,
    done: &mut BTreeMap<&'a str, Option<usize>>,
    errors: &mut Vec<V>,
) -> Option<usize> {
    if let Some(&d) = done.get(id) {
        return d;
    }
    if errors.len() >= 128 {
        return None;
    }
    if let Some(i) = trail.iter().position(|s| *s == id) {
        let mut cycle = trail[i..].to_vec();
        cycle.push(id);
        errors.push(json!({"code":"cycle","group":id,"path":cycle}));
        return None;
    }
    let Some(g) = all.get(id) else {
        errors.push(json!({"code":"missing-child","group":trail.last(),"reference":id}));
        return None;
    };
    trail.push(id);
    let mut d = Some(1);
    for m in &g.members {
        if let Member::Group { group_id } = m {
            let child = depth(group_id, all, trail, done, errors);
            d = d.zip(child).map(|(a, b)| a.max(1 + b));
        }
    }
    if let Some(n) = d
        && n > 8
    {
        if errors.len() < 128 {
            errors.push(json!({"code":"too-deep","group":id,"depth":n}));
        }
        d = None;
    }
    trail.pop();
    // Cache invalid subgraphs as well, so a shared subtree is walked once.
    done.insert(id, d);
    d
}
pub(super) fn check<'a>(
    spec: &Spec,
    groups: &'a [Group],
    out: &mut Resolution,
) -> BTreeMap<&'a str, usize> {
    let mut all = BTreeMap::new();
    let mut seen = BTreeSet::new();
    if groups.iter().all(|g| g.disabled) {
        out.error("no-groups", "");
    }
    let mut ids = BTreeSet::new();
    for g in groups {
        if !ids.insert(g.id.to_ascii_lowercase())
            || !id(&g.id)
            || !target(&g.id)
            || matches!(g.id.as_str(), "DIRECT" | "REJECT")
            || all.insert(g.id.as_str(), g).is_some()
        {
            out.error("invalid-id", &g.id);
        }
        if !valid_name(&g.name) || !seen.insert(g.name.to_lowercase()) {
            out.error("invalid-name", &g.id);
        }
        if !TYPES.contains(&g.kind.as_str()) {
            out.error("invalid-type", &g.id);
        }
    }
    for g in groups.iter().filter(|g| !g.disabled) {
        for m in &g.members {
            if let Member::Group { group_id } = m
                && all
                    .get(group_id.as_str())
                    .is_some_and(|child| child.disabled)
            {
                out.error("disabled-child", &g.id);
                break;
            }
        }
    }
    let profile = spec.profile();
    let mut targets = spec
        .sources
        .iter()
        .flat_map(|s| s.items.iter().map(|i| &i.target))
        .chain(spec.rules.iter().chain(&spec.additions).map(|i| &i.target))
        .chain(spec.definitions.iter().map(|x| &x.target))
        .chain(
            profile
                .guards
                .iter()
                .chain(&profile.exceptions)
                .chain(&profile.bypass)
                .chain(&profile.before)
                .chain(&profile.after)
                .map(|r| &r.target),
        )
        .chain([&spec.terminal]);
    if !spec.targets.is_empty() {
        out.error("legacy-targets", "");
    }
    for value in targets.by_ref() {
        if !matches!(value.as_str(), "REJECT" | "DIRECT" | "Advertising")
            && all.get(value.as_str()).is_none_or(|g| g.disabled)
        {
            out.error("missing-target", value);
        }
    }
    let mut done = BTreeMap::new();
    for key in all.keys() {
        if let Some(d) = depth(key, &all, &mut vec![], &mut done, &mut out.errors) {
            out.depth = out.depth.max(d);
        }
    }
    done.into_iter()
        .filter_map(|(id, depth)| depth.map(|d| (id, d)))
        .collect()
}
