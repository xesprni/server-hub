use super::*;
use combine::{Batch, Match};
use std::collections::HashMap;

pub(super) fn resolve(
    spec: &Spec,
    order: &mut Vec<String>,
    index: &mut HashMap<String, Match>,
    batches: &[Batch],
    choices: &[String],
) {
    let mut prior = HashMap::new();
    let mut lifted = BTreeMap::<usize, Vec<usize>>::new();
    let mut moved = BTreeSet::new();
    for (pos, s) in order.iter().enumerate() {
        let suffix = s.strip_prefix("DOMAIN-SUFFIX,");
        let Some(mut tail) = s.strip_prefix("DOMAIN,").or(suffix) else {
            continue;
        };
        let first = index[s].winner;
        if batches[first].source > 0 {
            let mut parents = vec![];
            loop {
                if let Some(&i) = prior.get(tail) {
                    parents.push(i);
                }
                let Some((_, next)) = tail.split_once('.') else {
                    break;
                };
                tail = next;
            }
            parents.sort_unstable();
            if let Some(anchor) = parents.first().copied() {
                let earlier = parents
                    .iter()
                    .map(|i: &usize| index[&order[*i]].winner)
                    .collect::<Vec<_>>();
                let item = index.get_mut(s).expect("indexed condition");
                let chosen = spec.decisions.get(s);
                let promote = chosen
                    .is_some_and(|v| item.origins.iter().any(|i| &choices[*i] == v))
                    && earlier.iter().all(|i| batches[*i].source > 0);
                let mut origins = earlier;
                for &n in &item.origins {
                    if !origins.contains(&n) {
                        origins.push(n);
                    }
                }
                item.origins = origins;
                item.winner = item.origins[0];
                if promote {
                    lifted.entry(anchor).or_default().push(pos);
                    moved.insert(pos);
                }
            }
        }
        if let Some(host) = suffix {
            prior.insert(host, pos);
        }
    }
    if !moved.is_empty() {
        let mut rows = vec![];
        for (i, line) in order.iter().enumerate() {
            if let Some(list) = lifted.get(&i) {
                for j in list {
                    rows.push(order[*j].clone());
                }
            }
            if !moved.contains(&i) {
                rows.push(line.clone());
            }
        }
        *order = rows;
    }
}
