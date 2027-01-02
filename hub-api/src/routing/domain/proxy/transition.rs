//! Checks that depend on both sides of a draft edit. Static graph checks
//! alone cannot distinguish an intentional REJECT from a promoted fallback.
use super::*;

pub fn disabling(previous: &Spec, next: &Spec) -> BTreeSet<String> {
    let enabled = next
        .proxy_groups
        .iter()
        .flatten()
        .filter(|g| !g.disabled)
        .map(|g| &g.id)
        .collect::<BTreeSet<_>>();
    previous
        .proxy_groups
        .iter()
        .flatten()
        .filter(|g| !g.disabled && !enabled.contains(&g.id))
        .map(|g| g.id.clone())
        .collect()
}

struct Route<'a> {
    label: &'a str,
    target: &'a str,
    enabled: bool,
    optional: bool,
    transport: Option<(bool, bool)>,
    layer_len: usize,
}

fn routes(spec: &Spec) -> BTreeMap<String, Route<'_>> {
    let mut rows = BTreeMap::new();
    for r in spec.rules.iter().chain(&spec.additions) {
        rows.insert(
            format!("custom:{}", r.id),
            Route {
                label: &r.value,
                target: &r.target,
                enabled: r.enabled,
                optional: true,
                transport: None,
                layer_len: 0,
            },
        );
    }
    for source in &spec.sources {
        for b in &source.items {
            let label = spec
                .distribution
                .as_ref()
                .and_then(|d| d.aliases.get(&b.path))
                .unwrap_or(&b.path);
            rows.insert(
                format!("{}:{}", source.id, b.path),
                Route {
                    label,
                    target: &b.target,
                    enabled: b.enabled,
                    optional: false,
                    transport: None,
                    layer_len: 0,
                },
            );
        }
    }
    for d in &spec.definitions {
        rows.insert(
            format!("definition:{}", d.code),
            Route {
                label: &d.code,
                target: &d.target,
                enabled: d.enabled,
                optional: false,
                transport: None,
                layer_len: 0,
            },
        );
    }
    let p = spec.profile();
    for (layer, items) in [&p.guards, &p.exceptions, &p.bypass, &p.before, &p.after]
        .iter()
        .enumerate()
    {
        for (index, r) in items.iter().enumerate() {
            rows.insert(
                format!("profile:{layer}:{index}"),
                Route {
                    label: &r.condition,
                    target: &r.target,
                    enabled: true,
                    optional: false,
                    transport: Some((r.udp, r.udp_only)),
                    // A duplicate predicate may otherwise slide into a deleted slot.
                    layer_len: items.len(),
                },
            );
        }
    }
    rows
}

pub fn changes(previous: &Spec, next: &Spec) -> Vec<V> {
    let new = routes(next);
    let mut out = vec![];
    for (key, old) in routes(previous) {
        if !old.optional
            && let Some(row) = new.get(&key)
            && old.target != row.target
            && old.label == row.label
            && old.transport == row.transport
        {
            out.push(json!({"field":"target","name":row.label,"change":"edit","before":old.target,"after":row.target}));
        }
    }
    out
}

fn affected(g: &Group, disabled: &BTreeSet<String>) -> bool {
    g.members
        .iter()
        .any(|m| matches!(m,Member::Group{group_id} if disabled.contains(group_id)))
}

fn promotes(
    old: &Group,
    new: &Group,
    before: &Resolution,
    after: &Resolution,
    value: &str,
) -> bool {
    let explicit =
        |g: &Group| matches!(g.members.first(),Some(Member::Builtin{value:v}) if v==value);
    let effective = |r: &Resolution| {
        r.groups
            .iter()
            .find(|x| x["id"] == old.id)
            .and_then(|x| x["ordered"].get(0))
            .is_some_and(|x| x == value)
    };
    (explicit(new) && !explicit(old)) || (effective(after) && !effective(before))
}

fn direct(g: &Group) -> usize {
    g.members
        .iter()
        .filter(|m| matches!(m, Member::Builtin{value} if value=="DIRECT"))
        .count()
}
fn dynamic(g: &Group) -> bool {
    g.members
        .iter()
        .any(|m| !matches!(m, Member::Group { .. } | Member::Builtin { .. }))
}

// Only unbound, structurally nonempty pools can be temporarily vacant.
pub fn vacant(previous: &Spec, next: &Spec, pool: Option<&[V]>, err: &V) -> bool {
    let Some(pool) = pool else { return false };
    let groups = next.proxy_groups.as_deref().unwrap_or_default();
    let Some(g) = groups.iter().find(|g| err["group"] == g.id) else {
        return false;
    };
    if next.group_subscription.is_some() || g.members.is_empty() {
        return false;
    }
    let code = err["code"].as_str().unwrap_or_default();
    let filter =
        code == "empty-group" && g.members.iter().all(|m| matches!(m, Member::Filter { .. }));
    let empty = pool.is_empty();
    let existing = filter || (empty && matches!(code, "empty-group" | "unavailable-member"));
    let Some(old) = &previous.proxy_groups else {
        return empty && filter;
    };
    old.iter().any(|o| {
        o.id == g.id
            && ((empty && filter) || (!o.disabled && existing))
            && json!(o.members) == json!(g.members)
    })
}

pub fn check(
    previous: &Spec,
    next: &Spec,
    disabled: &BTreeSet<String>,
    before: Option<&[V]>,
    after: Option<&[V]>,
    confirmed: bool,
) -> Result<()> {
    let parents = previous
        .proxy_groups
        .iter()
        .flatten()
        .filter(|g| affected(g, disabled))
        .map(|g| g.id.clone())
        .collect::<BTreeSet<_>>();
    let Some(groups) = &next.proxy_groups else {
        return Err(conflict("cannot remove group definitions"));
    };
    let layout = resolve_including(next, after, &parents)?;
    for err in &layout.errors {
        ensure(
            !parents.iter().any(|id| err["group"] == *id) && vacant(previous, next, after, err),
            if err["code"] == "empty-group" {
                conflict("empty-group")
            } else {
                conflict("invalid policy graph")
            },
        )?;
    }
    if disabled.is_empty() {
        return Ok(());
    }
    let destinations = routes(next);
    for (key, old) in routes(previous) {
        if !disabled.contains(old.target) {
            continue;
        }
        let Some(row) = destinations.get(&key) else {
            ensure(old.optional, conflict("protected rule"))?;
            continue;
        };
        ensure(
            old.optional
                || (old.label == row.label
                    && old.transport == row.transport
                    && old.layer_len == row.layer_len),
            conflict("protected rule"),
        )?;
        ensure(!old.enabled || row.enabled, conflict("rule was disabled"))?;
        ensure(
            confirmed || row.target != "DIRECT",
            conflict("confirm direct exit"),
        )?;
    }
    if disabled.contains(&previous.terminal) {
        ensure(
            confirmed || next.terminal != "DIRECT",
            conflict("confirm direct exit"),
        )?;
        if previous.client == "mihomo"
            && let Some(last) = previous.policy.as_ref().and_then(|p| p.order.last())
            && previous
                .sources
                .iter()
                .flat_map(|s| &s.items)
                .any(|i| i.path == *last && i.target == previous.terminal)
        {
            ensure(
                next.sources
                    .iter()
                    .flat_map(|s| &s.items)
                    .any(|i| i.path == *last && i.target == next.terminal),
                conflict("terminal coverage must match final route"),
            )?;
        }
    }

    ensure(
        !groups.iter().any(|g| affected(g, disabled)),
        conflict("unresolved parent"),
    )?;
    if parents.is_empty() {
        return Ok(());
    }
    let was = resolve_including(previous, before, &parents)?;
    for old in previous
        .proxy_groups
        .iter()
        .flatten()
        .filter(|g| parents.contains(&g.id))
    {
        let Some(g) = groups.iter().find(|g| g.id == old.id) else {
            continue;
        };
        ensure(!g.members.is_empty(), conflict("empty-group"))?;
        // Lack of permission is not a verified empty inventory.
        ensure(
            (before.is_some() || !dynamic(old)) && (after.is_some() || !dynamic(g)),
            DENY,
        )?;
        ensure(
            !promotes(old, g, &was, &layout, "REJECT"),
            conflict("reject-becomes-primary"),
        )?;
        // A pre-existing DIRECT may also be moved into the retired child's
        // slot without increasing the number of built-ins.
        let shifted = old
            .members
            .iter()
            .filter(|m| !matches!(m,Member::Group{group_id} if disabled.contains(group_id)))
            .collect::<Vec<_>>();
        let replaced = old
            .members
            .iter()
            .zip(&g.members)
            .enumerate()
            .any(|(i, (from, to))| {
                matches!(from,Member::Group{group_id} if disabled.contains(group_id))
                    && matches!(to, Member::Builtin{value} if value=="DIRECT")
                    && !matches!(shifted.get(i),Some(Member::Builtin{value}) if value=="DIRECT")
            });
        ensure(
            confirmed
                || (!replaced
                    && direct(g) <= direct(old)
                    && !promotes(old, g, &was, &layout, "DIRECT")),
            conflict("confirm direct exit"),
        )?;
    }
    Ok(())
}

// Per-member match counts for parents normally omitted from the renderer.
// No node names or addresses are returned for inactive groups.
pub fn matches(spec: &Spec, pool: Option<&[V]>) -> Result<V> {
    let Some(nodes) = pool else {
        return Ok(json!({}));
    };
    let inspect = spec
        .proxy_groups
        .iter()
        .flatten()
        .filter(|g| {
            (g.disabled || nodes.is_empty())
                && dynamic(g)
                && g.members.iter().any(|m| matches!(m, Member::Group { .. }))
        })
        .map(|g| g.id.clone())
        .collect::<BTreeSet<_>>();
    let mut counts = json!({});
    if !inspect.is_empty() {
        let mut diagnostic = spec.clone();
        for g in diagnostic.proxy_groups.iter_mut().flatten() {
            g.disabled = !inspect.contains(&g.id);
        }
        for g in resolve(&diagnostic, Some(nodes))?.groups {
            counts[field(&g, "id")?] = json!(
                g["members"]
                    .as_array()
                    .ok_or(DOWN)?
                    .iter()
                    .map(|v| v["matched"].clone())
                    .collect::<Vec<_>>()
            );
        }
    }
    Ok(counts)
}

#[cfg(test)]
mod tests;
