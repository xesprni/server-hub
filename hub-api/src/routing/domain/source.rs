use super::*;
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Origin {
    pub repo: String,
    pub reference: String,
    pub path: String,
    pub adapter: String,
}
impl Origin {
    pub fn parse(v: &V) -> Result<Self> {
        let cfg: Self = serde_json::from_value(v.clone()).map_err(|_| BAD)?;
        let (owner, repo) = cfg.repo.split_once('/').ok_or(BAD)?;
        ensure(
            id(owner)
                && id(repo)
                && !repo.ends_with(".git")
                && !repo.contains("..")
                && owner
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-'),
            BAD,
        )?;
        ensure(
            path_allowed(&cfg.reference)
                && !cfg.reference.contains("..")
                && cfg.reference.len() <= 120
                && path_allowed(&cfg.path)
                && cfg.path.split('/').count() <= 5
                && matches!(cfg.adapter.as_str(), "v2fly" | "meta" | "classical"),
            BAD,
        )?;
        Ok(cfg)
    }
    pub fn version(&self, sha: &str) -> String {
        hash(
            json!([
                self.repo.to_lowercase(),
                self.reference,
                self.path,
                self.adapter,
                sha
            ])
            .to_string(),
        )
    }
    /// A previous pin or branch of the same native collection is eligible for rollback.
    pub fn compatible(&self, previous: &V) -> bool {
        Self::parse(previous).is_ok_and(|old| {
            old.repo.eq_ignore_ascii_case(&self.repo)
                && old.path == self.path
                && old.adapter == self.adapter
        })
    }
    pub fn accepts(&self, relative: &str) -> bool {
        match self.adapter.as_str() {
            "v2fly" => !relative.contains('/'),
            "meta" => {
                relative.ends_with(".list")
                    && matches!(
                        relative.split('/').collect::<Vec<_>>().as_slice(),
                        ["geoip" | "geosite", "classical", _]
                    )
            }
            "classical" => {
                relative.ends_with(".list")
                    || relative.ends_with(".yaml")
                    || relative.ends_with(".yml")
            }
            _ => false,
        }
    }
}

#[derive(Clone)]
pub struct Source {
    pub id: i64,
    pub actor: String,
    pub name: String,
    pub group: String,
    pub origin: Origin,
    pub revision: i64,
    pub draft: bool,
    pub deleted: bool,
    pub enabled: bool,
    pub active: String,
    pub checked: i64,
    pub synced: i64,
    pub hours: i32,
    pub running: i64,
    pub started: i64,
    pub error: String,
}
impl Source {
    pub fn visible(&self, a: &Actor) -> bool {
        !self.deleted
            && (!self.draft || a.name == self.actor)
            && (self.group == "*" || a.group(&self.group).is_ok())
    }
    pub fn writable(&self, a: &Actor) -> bool {
        a.unrestricted()
            || self.group != "*" && a.can("routing-sources") && a.group(&self.group).is_ok()
    }
    pub fn expired(&self) -> bool {
        self.running != 0 && self.started + 600 < now()
    }
    pub fn due(&self) -> bool {
        self.running == 0
            && self.enabled
            && !self.draft
            && self.hours > 0
            && self.checked + i64::from(self.hours) * 3600 <= now()
    }
    pub fn status(&self) -> &'static str {
        if self.running != 0 {
            "syncing"
        } else if !self.error.is_empty() {
            "failed"
        } else if self.active.is_empty() {
            "empty"
        } else {
            "ready"
        }
    }
}

#[test]
fn strict_reference() {
    for repo in [
        "https://example.test/item",
        "foo@example.test/x",
        "a/../b",
        "abc/def.git",
        "a/host:80",
        "a/b?test",
    ] {
        assert!(
            Origin::parse(&json!({"repo":repo,"path":"data","adapter":"v2fly","reference":"main"}))
                .is_err()
        );
    }
}
