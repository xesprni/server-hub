//! Checks that depend on both sides of a draft edit. Static graph checks
//! alone cannot distinguish an intentional REJECT from a promoted fallback.
use super::*;

pub fn disabling(previous: &Spec, next: &Spec) -> BTreeSet<String> {
    let mut ids = BTreeSet::new();
    for g in next.proxy_groups.iter().flatten().filter(|g| g.disabled) {
        if previous
            .proxy_groups
            .iter()
            .flatten()
            .any(|old| old.id == g.id && !old.disabled)
        {
            ids.insert(g.id.clone());
        }
    }
    ids
}

struct Route<'a> {
    label: &'a str,
    target: &'a str,
    enabled: bool,
    optional: bool,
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
        {
            out.push(json!({"field":"target","name":row.label,"change":"edit","before":old.target,"after":row.target}));
        }
    }
    out
}

fn rejects(g: &Group, layout: &Resolution) -> (bool, bool) {
    let explicit = matches!(g.members.first(),Some(Member::Builtin{value}) if value=="REJECT");
    let resolved = layout
        .groups
        .iter()
        .find(|x| x["id"] == g.id)
        .and_then(|x| x["ordered"].get(0))
        .is_some_and(|x| x == "REJECT");
    (explicit, resolved)
}

pub fn check(
    previous: &Spec,
    next: &Spec,
    disabled: &BTreeSet<String>,
    nodes: Option<&[V]>,
    confirmed: bool,
) -> Result<()> {
    let layout = resolve(next, nodes)?;
    ensure(layout.structure_valid, conflict("invalid policy graph"))?;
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
    let was = resolve(previous, nodes)?;
    for g in next.proxy_groups.iter().flatten() {
        ensure(
            !g.members
                .iter()
                .any(|m| matches!(m,Member::Group{group_id} if disabled.contains(group_id))),
            conflict("unresolved parent"),
        )?;
        let Some(old) = previous
            .proxy_groups
            .iter()
            .flatten()
            .find(|old| old.id == g.id)
        else {
            continue;
        };
        if old
            .members
            .iter()
            .any(|m| matches!(m,Member::Group{group_id} if disabled.contains(group_id)))
        {
            ensure(!g.members.is_empty(), conflict("empty-group"))?;
            let (raw_before, resolved_before) = rejects(old, &was);
            let (raw_after, resolved_after) = rejects(g, &layout);
            ensure(
                (!raw_after || raw_before) && (!resolved_after || resolved_before),
                conflict("reject-becomes-primary"),
            )?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn spec(mut rows: V) -> Spec {
        rows.as_array_mut().unwrap().push(json!({"id":"Pool","type":"select","name":"Pool","members":[{"kind":"builtin","value":"DIRECT"}]}));
        Spec::parse(&json!({"client":"mihomo","mode":"manual","terminal":"Pool","sources":[{"id":1,"items":[{"path":"base","target":"Pool","enabled":true}]}],"proxyGroups":rows})).unwrap()
    }
    #[test]
    fn primary_and_effective_empty_are_checked_before_writing() {
        let old = spec(json!([
            {"id":"Child","name":"Child","type":"select","members":[{"kind":"group","groupId":"Pool"}]},
            {"id":"Parent","name":"Parent","type":"select","members":[{"kind":"group","groupId":"Child"},{"kind":"builtin","value":"REJECT"}]}
        ]));
        let mut new = old.clone();
        new.proxy_groups.as_mut().unwrap()[0].disabled = true;
        let ids = disabling(&old, &new);
        let ns = [json!({"id":1,"name":"Tokyo"})];
        let verify = |s: &Spec| check(&old, s, &ids, Some(&ns), false);
        assert!(verify(&new).is_err());
        new.proxy_groups.as_mut().unwrap()[1].members.remove(0);
        assert!(verify(&new).is_err());
        let empty:Member=serde_json::from_value(json!({"kind":"filter","field":"name","mode":"keyword","include":["missing"],"exclude":[],"sort":"id-asc"})).unwrap();
        new.proxy_groups.as_mut().unwrap()[1]
            .members
            .insert(0, empty);
        assert!(verify(&new).is_err());
        new.proxy_groups.as_mut().unwrap()[1].members.pop();
        assert!(verify(&new).is_err());
        new.proxy_groups.as_mut().unwrap()[1]
            .members
            .push(Member::Group {
                group_id: "Pool".into(),
            });
        verify(&new).unwrap();
    }
    #[test]
    fn protected_targets_and_direct_confirmation() {
        let ids = shared::routing::plan::sample_ids();
        for mi in [true, false] {
            let old = Spec::parse(&shared::routing::plan::build(mi, &ids)).unwrap();
            let mut new = old.clone();
            new.proxy_groups
                .as_mut()
                .unwrap()
                .iter_mut()
                .find(|g| g.id == "Final")
                .unwrap()
                .disabled = true;
            let disabled = disabling(&old, &new);
            new.terminal = "DIRECT".into();
            let verify = |s: &Spec, ok| check(&old, s, &disabled, None, ok);
            assert!(verify(&new, true).is_err());
            let last = |s: &mut Spec, exit: &str| {
                s.sources
                    .iter_mut()
                    .flat_map(|r| &mut r.items)
                    .find(|r| r.path == *s.policy.as_ref().unwrap().order.last().unwrap())
                    .unwrap()
                    .target = exit.into()
            };
            last(&mut new, "DIRECT");
            assert!(verify(&new, false).is_err());
            verify(&new, true).unwrap();
            assert_eq!(changes(&old, &new).len(), 1);
            if mi {
                last(&mut new, "Default");
                assert!(verify(&new, true).is_err());
            }
            new.sources[0].items.pop();
            assert!(verify(&new, true).is_err());
        }
    }
}
