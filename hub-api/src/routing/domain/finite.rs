//! Expand bounded host languages only. Anchors and label boundaries are mandatory.
use regex_syntax::hir::{Class, Hir, HirKind, Look};
fn words(node: &Hir, budget: &mut usize) -> Option<Vec<String>> {
    *budget = budget.checked_sub(1)?;
    let result = match node.kind() {
        HirKind::Literal(bytes) => vec![std::str::from_utf8(&bytes.0).ok()?.to_owned()],
        HirKind::Capture(c) => return words(&c.sub, budget),
        HirKind::Empty => vec![String::new()],
        HirKind::Class(Class::Bytes(set)) => set
            .iter()
            .flat_map(|r| r.start()..=r.end())
            .map(|n| char::from(n).to_string())
            .collect(),
        HirKind::Class(Class::Unicode(set)) => set
            .iter()
            .flat_map(|r| r.start()..=r.end())
            .take(129)
            .map(|c| c.to_string())
            .collect(),
        HirKind::Alternation(subs) => {
            let mut out = vec![];
            for sub in subs {
                out.extend(words(sub, budget)?);
                if out.len() > 1024 {
                    return None;
                }
            }
            out
        }
        HirKind::Concat(subs) => {
            let mut out = vec![String::new()];
            for sub in subs {
                let part = words(sub, budget)?;
                if out.len() * part.len() > 1024 {
                    return None;
                }
                out = out
                    .iter()
                    .flat_map(|s| part.iter().map(move |p| format!("{s}{p}")))
                    .collect();
                *budget = budget.checked_sub(out.len())?;
            }
            out
        }
        HirKind::Repetition(r) if r.max == Some(1) && r.min == 0 => {
            let mut out = vec![String::new()];
            out.extend(words(&r.sub, budget)?);
            out
        }
        _ => return None,
    };
    *budget = budget.checked_sub(result.len())?;
    Some(result)
}
pub fn expand(expr: &str) -> Option<Vec<String>> {
    if !expr.is_ascii() || expr.contains("(?") || expr.contains(r"\W") || expr.contains(r"\D") {
        return None;
    }
    let prefix = expr.starts_with(r".+\.");
    let anchored = if prefix {
        format!("^{}", &expr[4..])
    } else {
        expr.to_owned()
    };
    let root = regex_syntax::ParserBuilder::new()
        .unicode(false)
        .build()
        .parse(&anchored)
        .ok()?;
    let HirKind::Concat(seq) = root.kind() else {
        return None;
    };
    let [head, body @ .., tail] = seq.as_slice() else {
        return None;
    };
    if !matches!(head.kind(), HirKind::Look(Look::Start))
        || !matches!(tail.kind(), HirKind::Look(Look::End))
    {
        return None;
    }
    let names = words(&Hir::concat(body.to_vec()), &mut 16384)?;
    let mut out = vec![];
    for name in names {
        if !name.contains('.')
            || name.len() > 251
            || name
                .split('.')
                .any(|part| part.is_empty() || part.len() > 63)
            || !name
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b".-_".contains(&b))
        {
            return None;
        }
        out.push(if prefix {
            format!("DOMAIN-WILDCARD,*.{name}")
        } else {
            format!("DOMAIN,{name}")
        });
    }
    Some(out)
}

pub fn covered(expr: &str, existing: &std::collections::BTreeSet<&str>) -> bool {
    let Ok(root) = regex_syntax::parse(expr) else {
        return false;
    };
    let HirKind::Concat(seq) = root.kind() else {
        return false;
    };
    let [.., last, tail] = seq.as_slice() else {
        return false;
    };
    let HirKind::Literal(bytes) = last.kind() else {
        return false;
    };
    if !matches!(tail.kind(), HirKind::Look(Look::End)) {
        return false;
    }
    std::str::from_utf8(&bytes.0).is_ok_and(|s| {
        s.match_indices('.')
            .any(|(i, _)| existing.contains(&s[i + 1..]))
    })
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn finite_only() {
        assert_eq!(expand(r"^edge[1-3]?\.example\.test$").unwrap().len(), 4);
        assert_eq!(
            expand(r".+\.zone[0-9][0-9]\.(example|test)$")
                .unwrap()
                .len(),
            200
        );
        for r in [
            r"^a\.test|b\.test$",
            r"^.+\.test$",
            r"a[0-9]\.test",
            r"^a.*\.test$",
            r"^\d\d\d\d\.test$",
        ] {
            assert!(expand(r).is_none(), "{r}");
        }
    }
}
