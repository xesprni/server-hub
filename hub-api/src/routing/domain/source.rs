use super::*;
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(deny_unknown_fields)]
pub struct Origin {
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub compose: bool,
    pub repo: String,
    pub reference: String,
    pub path: String,
    pub adapter: String,
}
impl Origin {
    pub fn parse(v: &V) -> Result<Self> {
        let cfg: Self = serde_json::from_value(v.clone()).map_err(|_| BAD)?;
        if cfg.observed() {
            let n = cfg
                .path
                .strip_prefix("asn/")
                .ok_or(BAD)?
                .parse::<u32>()
                .map_err(|_| BAD)?;
            ensure(
                !cfg.compose
                    && cfg.repo == shared::routing::registry::OBSERVER
                    && cfg.reference == "live"
                    && n > 0
                    && n < u32::MAX
                    && cfg.path == format!("asn/{n}"),
                BAD,
            )?;
            return Ok(cfg);
        }
        let (owner, repo) = cfg.repo.split_once('/').ok_or(BAD)?;
        ensure(
            id(owner)
                && id(repo)
                && !repo.to_ascii_lowercase().ends_with(".git")
                && !repo.ends_with('.')
                && !repo.contains("..")
                && owner
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-'),
            BAD,
        )?;
        ensure(
            path_allowed(&cfg.reference)
                && (!cfg.compose || matches!(cfg.adapter.as_str(), "v2fly" | "meta"))
                && !cfg.reference.contains("..")
                && cfg.reference.len() <= 120
                && path_allowed(&cfg.path)
                && cfg.path.split('/').count() <= 5
                && (matches!(
                    cfg.adapter.as_str(),
                    "v2fly" | "meta" | "classical" | "publication"
                ) || cfg.single()),
            BAD,
        )?;
        Ok(cfg)
    }
    pub fn version(&self, sha: &str) -> String {
        if self.compose {
            return hash(
                json!([
                    self,
                    sha,
                    "native-composition-2",
                    hash(shared::routing::RECIPES)
                ])
                .to_string(),
            );
        }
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
                && old.compose == self.compose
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
    pub fn observed(&self) -> bool {
        self.adapter == shared::routing::registry::FEED
    }
    pub fn single(&self) -> bool {
        matches!(
            self.adapter.as_str(),
            "routeviews"
                | "cidr"
                | "clash"
                | "china"
                | "autoproxy"
                | "dnsmasq"
                | "hosts"
                | "tracker"
                | "domains"
        )
    }
}

#[derive(Clone)]
pub struct Source {
    // Resolved from the immutable active version for rendering only.
    pub snapshot_date: String,
    pub snapshot_commit: String,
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
    pub fn retry_at(&self, time: i64) -> i64 {
        self.error
            .strip_prefix("rate_limited:")
            .and_then(|s| s.parse().ok())
            .filter(|&until| until > time)
            .unwrap_or(0)
    }
    pub fn current_error(&self, time: i64) -> &str {
        if self.error.starts_with("rate_limited:") {
            if self.retry_at(time) > 0 {
                "rate_limited"
            } else {
                ""
            }
        } else {
            &self.error
        }
    }
    pub fn due(&self) -> bool {
        self.running == 0
            && self.origin.adapter != "publication"
            && self.enabled
            && !self.draft
            && self.hours > 0
            && self.retry_at(now()) == 0
            && self.checked + i64::from(self.hours) * 3600 <= now()
    }
    pub fn status(&self, time: i64) -> &'static str {
        if self.running != 0 {
            "syncing"
        } else if !self.current_error(time).is_empty() {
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
    let mut v = json!({"repo":"example/native","reference":"main","path":"data","adapter":"v2fly"});
    let raw = Origin::parse(&v).unwrap();
    v["compose"] = json!(true);
    assert_ne!(
        raw.version("sample"),
        Origin::parse(&v).unwrap().version("sample")
    );
    assert!(!raw.compatible(&v));
    v["adapter"] = json!("classical");
    assert!(Origin::parse(&v).is_err());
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
