//! Data-only upstream format. A source path is never used as a local filesystem path.
use crate::domain::*;
use std::collections::{BTreeMap, BTreeSet};

mod adapt;
mod bundle;
pub(super) mod combine;
mod feeds;
mod finite;
mod groups;
pub(super) mod inspector;
mod native;
mod overlap;
pub(super) mod package;
mod plan;
pub(super) mod policy;
pub(super) mod projects;
pub(super) mod provenance;
pub(super) mod proxy;
pub(super) mod publication;
pub(super) mod render;
mod simulation;
mod source;
pub(super) mod variants;
pub use native::{canonical, validate};
pub use plan::*;
pub use source::*;
pub const MAX_FILES: usize = 16000;
pub const MAX_FILE: usize = 12 * 1024 * 1024;
pub const MAX_TOTAL: usize = 210 * 1024 * 1024;
pub struct SourceFile {
    pub payload: String,
    pub body: String,
    pub digest: String,
    pub entries: i32,
    pub kind: String,
    pub client: String,
    pub format: String,
    pub reason: String,
}
pub type Files = BTreeMap<String, SourceFile>;
pub struct Snapshot {
    pub sha: String,
    pub tree: String,
    pub files: Files,
    pub summary: V,
}
pub fn is_sha(s: &str) -> bool {
    s.len() == 40
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
pub fn path_allowed(s: &str) -> bool {
    s.len() <= 240
        && s.split('/').all(|p| {
            !p.is_empty()
                && !p.starts_with('.')
                && p.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"@!-_.".contains(&b))
        })
}
pub fn field<'a>(v: &'a V, key: &str) -> Result<&'a str> {
    v.get(key)
        .and_then(V::as_str)
        .filter(|s| !s.is_empty())
        .ok_or(BAD)
}

pub type Digests = BTreeMap<String, String>;
pub fn include_sequences(digests: &mut Digests, groups: Vec<(String, String)>) -> Result<()> {
    for (path, payload) in groups {
        let key = digests.get_mut(&path).ok_or(DOWN)?;
        key.push_str(&hash(payload));
    }
    Ok(())
}

pub fn difference(old: &Digests, new: &Digests) -> V {
    let mut removed = BTreeMap::<&String, BTreeSet<&String>>::new();
    for (p, h) in old {
        if !new.contains_key(p) {
            removed.entry(h).or_default().insert(p);
        }
    }
    let (mut added, mut modified, mut renamed) = (vec![], vec![], vec![]);
    for (p, h) in new {
        if let Some(previous) = old.get(p) {
            if previous != h {
                modified.push(p);
            }
        } else if let Some(from) = removed.get_mut(h).and_then(|set| set.pop_first()) {
            renamed.push(json!({"from":from,"to":p}));
        } else {
            added.push(p);
        }
    }
    let mut removed: Vec<_> = removed.into_values().flatten().collect();
    removed.sort_unstable();
    json!({"added":added,"modified":modified,"removed":removed,"renamed":renamed})
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn includes_compare_order_even_when_file_and_length_are_identical() {
        let mut old = Digests::from([("group".into(), hash("include:leaf"))]);
        let mut new = old.clone();
        include_sequences(&mut old, vec![("group".into(), "a\nb".into())]).unwrap();
        include_sequences(&mut new, vec![("group".into(), "b\na".into())]).unwrap();
        assert_eq!(difference(&old, &new)["modified"], json!(["group"]));
        assert_eq!(difference(&old, &old)["modified"], json!([]));
    }
    #[test]
    fn closed_paths_and_deterministic_rename() {
        for v in [
            "/tmp/a",
            "rule/../config",
            "a\\b",
            "a?bad",
            "http://a",
            "a%2Fb",
            "a//b",
        ] {
            assert!(!path_allowed(v))
        }
        let old = serde_json::from_value(json!({"a":"one","b":"two","d":"old","x":"one"})).unwrap();
        let new = serde_json::from_value(json!({"c":"one","b":"new","e":"three"})).unwrap();
        assert_eq!(
            difference(&old, &new),
            json!({"added":["e"],"modified":["b"],"removed":["d","x"],"renamed":[{"from":"a","to":"c"}]})
        );
    }
}
