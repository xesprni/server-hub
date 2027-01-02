//! A client-side include-all block is distinct from server-expanded filters.
//! Permit only one final filter, with a bounded, separator-safe regex.
use super::*;

// A static REJECT would become the first choice even with live nodes.
// Mihomo's native empty-fallback applies after both filters. Without it
// a group that loses every candidate resolves to COMPATIBLE (direct).
pub(super) const EMPTY: &str = "REJECT";

fn patterns(member: &Member) -> Result<(&str, Option<&str>)> {
    let Member::Filter {
        field,
        mode,
        include,
        exclude,
        sort,
    } = member
    else {
        return Err(BAD);
    };
    ensure(
        field == "name"
            && mode == "regex"
            && sort == "id-asc"
            && include.len() == 1
            && exclude.len() <= 1,
        BAD,
    )?;
    for s in include.iter().chain(exclude) {
        ensure(
            !s.is_empty()
                && s.len() <= 2048
                && s.trim() == s
                && !s.contains([',', '#', ';', '='])
                && !s.chars().any(char::is_control),
            BAD,
        )?;
    }
    ensure(exclude.is_empty() || include[0] == ".*", BAD)?;
    Ok((&include[0], exclude.first().map(String::as_str)))
}
pub(super) fn matching<'a>(pool: &'a [V], member: &Member) -> Result<Vec<&'a V>> {
    let (include, exclude) = patterns(member)?;
    let parse = |s: &str| {
        regex::RegexBuilder::new(s)
            .size_limit(262144)
            .dfa_size_limit(262144)
            .build()
            .map_err(|_| BAD)
    };
    let positive = parse(include)?;
    let negative = exclude.map(parse).transpose()?;
    let mut nodes = vec![];
    for node in pool {
        let name = format!("{}-{}", key(node, "name")?, num(node, "id")?);
        if positive.is_match(&name) && !negative.as_ref().is_some_and(|re| re.is_match(&name)) {
            nodes.push(node);
        }
    }
    Ok(nodes)
}

pub(super) fn options(g: &Group, spec: &Spec, item: &mut V, out: &mut Resolution) {
    if spec.distribution.is_some()
        && spec.client == "mihomo"
        && g.probe.timeout_ms.is_none()
        && spec
            .group_defaults
            .as_ref()
            .is_none_or(|p| p.timeout_ms.is_none())
        && let Some(probe) = item["probe"].as_object_mut()
    {
        probe.remove("timeout");
    }
    if !g.include_all {
        return;
    }
    let Some((last, prior)) = g.members.split_last() else {
        return;
    };
    let Ok((include, exclude)) = patterns(last) else {
        out.error("invalid-filter", &g.id);
        return;
    };
    if spec.distribution.is_none()
        || prior.iter().any(|s| !matches!(s, Member::Builtin { .. }))
        || (spec.client == "shadowrocket" && !prior.is_empty())
    {
        out.error("invalid-filter", &g.id);
    }
    item["filter"] = json!(include);
    item["exclude"] = json!(exclude);
    item["fixed"] = json!(
        prior
            .iter()
            .filter_map(|x| match x {
                Member::Builtin { value } => Some(value),
                _ => None,
            })
            .collect::<Vec<_>>()
    );
}

pub(super) fn render(g: &V, row: &mut V, conf: &mut String, list: &[&str]) -> Result<()> {
    if let Some(include) = g["filter"].as_str() {
        row["include-all"] = json!(true);
        row["filter"] = json!(include);
        row["empty-fallback"] = json!(EMPTY);
        if g["fixed"].as_array().is_some_and(|l| !l.is_empty()) {
            row["proxies"] = g["fixed"].clone();
        } else {
            row.as_object_mut().ok_or(BAD)?.remove("proxies");
        }
        conf.push_str("policy-regex-filter=");
        if let Some(exclude) = g["exclude"].as_str() {
            row["exclude-filter"] = json!(exclude);
            let (flag, pattern) = exclude
                .strip_prefix("(?i)")
                .map_or(("", exclude), |s| ("(?i)", s));
            conf.push_str(&format!("{flag}^(?!.*(?:{pattern})).*$"));
        } else {
            conf.push_str(include);
        }
        if g["type"] == "fallback" {
            row["lazy"] = json!(true);
        }
    } else {
        conf.push_str(&list.join(","));
    }
    Ok(())
}
