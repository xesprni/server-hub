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
    done: &mut BTreeMap<&'a str, usize>,
) -> std::result::Result<usize, V> {
    if let Some(i) = trail.iter().position(|s| *s == id) {
        let mut cycle = trail[i..].to_vec();
        cycle.push(id);
        return Err(json!({"code":"cycle","group":id,"path":cycle}));
    }
    if let Some(&d) = done.get(id) {
        return Ok(d);
    }
    let Some(g) = all.get(id) else {
        return Err(json!({"code":"missing-child","group":trail.last(),"reference":id}));
    };
    trail.push(id);
    let mut d = 1;
    for m in &g.members {
        if let Member::Group { group_id } = m {
            d = d.max(1 + depth(group_id, all, trail, done)?);
        }
    }
    if d > 8 {
        return Err(json!({"code":"too-deep","group":id,"depth":d}));
    }
    trail.pop();
    done.insert(id, d);
    Ok(d)
}
pub(super) fn check<'a>(
    spec: &Spec,
    groups: &'a [Group],
    out: &mut Resolution,
) -> BTreeMap<&'a str, usize> {
    let mut all = BTreeMap::new();
    let mut seen = BTreeSet::new();
    if groups.is_empty() {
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
            && !all.contains_key(value.as_str())
        {
            out.error("missing-target", value);
        }
    }
    let mut done = BTreeMap::new();
    for key in all.keys() {
        match depth(key, &all, &mut vec![], &mut done) {
            Ok(d) => out.depth = out.depth.max(d),
            Err(problem) => {
                out.errors.push(problem);
                break;
            }
        }
    }
    done
}
