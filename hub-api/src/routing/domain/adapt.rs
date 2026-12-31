use super::*;
use combine::Batch;

// Individual choices bind to occurrences. The separate review seal binds the
// complete chosen set, replacements, plan identity, order and version vector.
pub(super) fn apply(spec: &Spec, batches: &mut [Batch]) -> Result<V> {
    let (mut expanded, mut covered, mut terminal) = (0, 0, 0);
    let (mut excluded, mut pending, mut reviewed) = (vec![], vec![], vec![]);
    let mut unused = spec.conversions.keys().cloned().collect::<BTreeSet<_>>();
    let mut stale = spec
        .policy
        .as_ref()
        .map(|p| p.excluded.clone())
        .unwrap_or_default();
    let mut extra = 0;
    let mut transformations = vec![];
    if spec.client == "shadowrocket" {
        let last = batches.len().saturating_sub(1);
        for (i, b) in batches.iter_mut().enumerate() {
            if !b.payload.contains("DOMAIN-REGEX,") {
                continue;
            }
            let existing = b
                .payload
                .lines()
                .filter_map(|s| s.strip_prefix("DOMAIN-SUFFIX,"))
                .collect::<BTreeSet<_>>();
            let mut lines = vec![];
            for raw in b.payload.lines() {
                let Some(expr) = raw.strip_prefix("DOMAIN-REGEX,") else {
                    lines.push(raw.to_string());
                    continue;
                };
                let mut record = |method: &str| {
                    if transformations.len() < 2048 {
                        transformations
                            .push(json!({"path":b.path,"expression":hash(expr),"method":method}));
                    }
                };
                if let Some(items) = finite::expand(expr) {
                    record("finite");
                    extra += items.len();
                    ensure(extra <= 100_000, conflict("expansion limit"))?;
                    if spec.profile().literal_wildcards.iter().any(|s| s == expr) {
                        lines.extend(
                            items
                                .into_iter()
                                .map(|s| s.replacen("DOMAIN,", "DOMAIN-WILDCARD,", 1)),
                        );
                    } else {
                        lines.extend(items);
                    }
                    expanded += 1;
                } else if finite::covered(expr, &existing) {
                    record("suffix");
                    covered += 1;
                } else if spec.terminal_coverage
                    && i == last
                    && b.target == spec.terminal
                    && b.source > 0
                    && spec
                        .policy
                        .as_ref()
                        .is_none_or(|p| !p.reject.contains(&b.path) && !p.direct.contains(&b.path))
                {
                    record("terminal");
                    terminal += 1;
                } else {
                    let id = hash(
                        json!([
                            "choice-2", b.source, b.lineage, b.version, b.path, b.target, raw
                        ])
                        .to_string(),
                    );
                    let mut row = json!({"id":id,"index":i,"source":b.source,"path":b.path,"condition":raw,"target":b.target});
                    if let Some(v) = spec.conversions.get(&id) {
                        ensure(unused.remove(&id), BAD)?;
                        let replacement = native::canonical(v)?;
                        // Manual narrowing can only pick one exact name already matched by
                        // the source regex. Arbitrary suffix/keyword widening is never safe.
                        let host = replacement
                            .strip_prefix("DOMAIN,")
                            .ok_or(conflict("unsafe conversion"))?;
                        ensure(
                            regex::Regex::new(expr).is_ok_and(|re| re.is_match(host)),
                            conflict("unsafe conversion"),
                        )?;
                        row["replacement"] = json!(replacement);
                        lines.push(replacement);
                        reviewed.push(row);
                    } else if stale.remove(&id) {
                        excluded.push(row);
                    } else {
                        if pending.len() < 100 {
                            pending.push(row);
                        }
                        lines.push(raw.to_owned());
                    }
                }
            }
            b.payload = lines.join("\n");
        }
    }
    let obsolete = unused.len() + stale.len();
    Ok(
        json!({"transformations":transformations,"expanded":expanded,"covered":covered,"terminal":terminal,"reviewed":reviewed.len(),"replacements":reviewed,"excluded":excluded,"pending":pending,"obsolete":obsolete}),
    )
}
