use super::*;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Spec {
    #[serde(rename = "node_group_ids", default)]
    #[serde(skip_serializing_if = "Vec::is_empty")]
    pub node_group_ids: Vec<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub distribution: Option<publication::Distribution>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub module_exceptions: Option<Vec<String>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub proxy_groups: Option<Vec<proxy::Group>>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_defaults: Option<proxy::Probe>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub group_subscription: Option<i64>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<package::Profile>,
    #[serde(default)]
    pub accepted: String,
    #[serde(default)]
    pub import_receipt: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub policy: Option<policy::Policy>,
    #[serde(default)]
    pub variants: bool,
    #[serde(default)]
    pub definitions: Vec<projects::Definition>,
    #[serde(default)]
    pub project_source: Option<i64>,
    #[serde(default)]
    pub telemetry: bool,
    #[serde(default)]
    pub terminal_coverage: bool,
    #[serde(default)]
    pub template: bool,

    pub client: String,
    pub mode: String,
    #[serde(default)]
    pub ad_block: bool,
    #[serde(default)]
    pub targets: BTreeMap<String, String>,
    #[serde(default)]
    pub rules: Vec<Custom>,
    #[serde(default)]
    pub additions: Vec<Custom>,
    #[serde(default)]
    pub decisions: BTreeMap<String, String>,
    #[serde(default)]
    pub resolutions: String,
    #[serde(default)]
    pub conversions: BTreeMap<String, String>,
    pub sources: Vec<Selection>,
    pub terminal: String,
    #[serde(default)]
    pub sniff: bool,
    #[serde(default)]
    pub reject_quic: bool,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Selection {
    pub id: i64,
    pub items: Vec<Binding>,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Binding {
    pub path: String,
    pub target: String,
    pub enabled: bool,
    #[serde(default)]
    pub pin: String,
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Custom {
    pub id: String,
    #[serde(rename = "type")]
    pub kind: String,
    pub value: String,
    pub target: String,
    pub enabled: bool,
}
#[derive(Clone, Serialize)]
pub struct Plan {
    #[serde(skip)]
    pub reviewer: String,
    pub id: i64,
    pub revision: i64,
    pub name: String,
    pub group: String,
    pub enabled: bool,
    pub spec: Spec,
}
pub struct Link {
    pub digest: String,
    pub id: i64,
    pub name: String,
    pub revision: i64,
    pub plan: i64,
    pub owner: String,
    pub enabled: bool,
    pub expires: i64,
    pub kind: String,
    pub subscription: Option<i64>,
    pub path: String,
}

pub fn label(s: &str) -> Result<String> {
    ensure(
        !s.trim().is_empty() && s.len() <= 96 && !s.chars().any(char::is_control),
        BAD,
    )?;
    Ok(s.trim().to_owned())
}
fn safe_domain(input: &str) -> bool {
    input.len() <= 253
        && input.split('.').all(|part| {
            !part.is_empty()
                && part.len() <= 63
                && !part.starts_with('-')
                && !part.ends_with('-')
                && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
        })
        && !input.ends_with(".local")
        && !input.ends_with(".internal")
        && input != "localhost"
}
impl Custom {
    fn validate(&self) -> Result<()> {
        ensure(id(&self.id) && !shared::digest(&self.id), BAD)?;
        let value = self.value.to_ascii_lowercase();
        let v = value.as_str();
        let valid = match self.kind.as_str() {
            "DOMAIN" | "DOMAIN-SUFFIX" => {
                safe_domain(v) && v.contains('.') && v.parse::<std::net::IpAddr>().is_err()
            }
            "DOMAIN-KEYWORD" => id(v),
            "IP-CIDR" | "IP-CIDR6" => v
                .parse::<ipnet::IpNet>()
                .is_ok_and(|net| net.addr().is_ipv4() == (self.kind == "IP-CIDR")),
            "IP-ASN" => v.parse::<u32>().is_ok_and(|a| a > 0 && v == a.to_string()),
            _ => false,
        };
        ensure(valid, BAD)
    }
    pub fn condition(&self, mi: bool) -> String {
        let kind = if !mi && self.kind == "IP-CIDR6" {
            "IP6-CIDR"
        } else {
            &self.kind
        };
        format!("{kind},{}", self.value.to_ascii_lowercase())
    }
}

pub const POLICIES: &[&str] = &["Default", "AI", "Media", "Final"];
pub const REGIONS: &[&str] = &["HK", "TW", "JP", "SG", "KR", "US", "Other", "All"];
pub fn target(s: &str) -> bool {
    matches!(s, "DIRECT" | "REJECT") || REGIONS.contains(&s) || policy_name(s)
}
pub fn policy_name(s: &str) -> bool {
    s.len() <= 48
        && s.bytes().next().is_some_and(|c| c.is_ascii_alphabetic())
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
        && !REGIONS.contains(&s)
        && !matches!(
            s.to_ascii_uppercase().as_str(),
            "DIRECT"
                | "REJECT"
                | "REJECT-NO-DROP"
                | "PASS"
                | "GLOBAL"
                | "PROXY"
                | "MATCH"
                | "ADVERTISING"
                | "COMPATIBLE"
                | "REJECT-DROP"
        )
        && !s.ends_with("-Auto")
}
impl Spec {
    // Existing wire values are symbolic destinations, never a preloaded service catalog.
    pub fn policies(&self) -> Vec<&str> {
        let mut out = POLICIES.to_vec();
        let profile = self.profile();
        let candidates = self
            .definitions
            .iter()
            .map(|d| &d.target)
            .chain(
                self.sources
                    .iter()
                    .flat_map(|x| x.items.iter().map(|i| &i.target)),
            )
            .chain(self.rules.iter().chain(&self.additions).map(|r| &r.target))
            .chain(self.targets.keys())
            .chain([&self.terminal])
            .chain(profile.defaults.keys())
            .chain(profile.defaults.values())
            .chain(
                profile
                    .exceptions
                    .iter()
                    .chain(&profile.guards)
                    .chain(&profile.bypass)
                    .chain(&profile.before)
                    .chain(&profile.after)
                    .map(|r| &r.target),
            );
        for x in candidates {
            if policy_name(x) && !out.contains(&x.as_str()) {
                out.push(x)
            }
        }
        out
    }
    pub fn profile(&self) -> &package::Profile {
        static EMPTY: std::sync::LazyLock<package::Profile> =
            std::sync::LazyLock::new(Default::default);
        self.profile
            .as_ref()
            .or_else(|| self.distribution.as_ref().map(|p| &p.profile))
            .unwrap_or(&EMPTY)
    }
    pub fn parse(input: &V) -> Result<Self> {
        ensure(input.to_string().len() <= 256 * 1024, BAD)?;
        let spec: Self = serde_json::from_value(input.clone()).map_err(|_| BAD)?;
        ensure(
            spec.node_group_ids.len() <= 100
                && spec.node_group_ids.iter().all(|id| *id > 0)
                && matches!(spec.client.as_str(), "mihomo" | "shadowrocket")
                && matches!(spec.mode.as_str(), "hybrid" | "manual" | "fallback")
                && (spec.client == "mihomo" || !spec.ad_block)
                && spec.rules.len() + spec.additions.len() <= 512
                && spec.decisions.len() <= 1024
                && spec.conversions.len() <= 512
                && target(&spec.terminal)
                && !spec.sources.is_empty()
                && spec.sources.len() <= 32,
            BAD,
        )?;
        for (name, exit) in &spec.targets {
            ensure(
                policy_name(name)
                    && (matches!(exit.as_str(), "DIRECT" | "REJECT")
                        || REGIONS.contains(&exit.as_str())),
                BAD,
            )?;
        }
        let mut custom = BTreeSet::new();
        for r in spec.rules.iter().chain(&spec.additions) {
            r.validate()?;
            ensure(custom.insert(&r.id) && target(&r.target), BAD)?;
        }
        let mut ids = BTreeSet::new();
        let mut total = 0;
        for source in &spec.sources {
            ensure(source.id > 0 && ids.insert(source.id), BAD)?;
            let mut paths = BTreeSet::new();
            for item in &source.items {
                ensure(
                    path_allowed(&item.path)
                        && paths.insert(&item.path)
                        && (target(&item.target)
                            || (spec.client == "mihomo" && item.target == "Advertising"))
                        && (item.pin.is_empty() || shared::digest(&item.pin)),
                    BAD,
                )?;
                total += 1;
            }
            ensure(
                source.items.iter().any(|i| i.enabled)
                    || spec.distribution.as_ref().is_some_and(|d| {
                        d.extra
                            .values()
                            .chain(d.combine.values().flatten())
                            .any(|x| x.uses(source.id))
                    }),
                BAD,
            )?;
        }
        ensure(total <= 128, BAD)?;
        for (k, v) in &spec.conversions {
            ensure(
                (shared::digest(k) || k.starts_with("DOMAIN-REGEX,"))
                    && k.len() <= 1024
                    && v.starts_with("DOMAIN")
                    && !v.starts_with("DOMAIN-REGEX"),
                BAD,
            )?;
            native::canonical(v)?;
        }
        ensure(
            spec.decisions
                .iter()
                .all(|(k, v)| k.len() <= 1024 && shared::digest(v)),
            BAD,
        )?;
        ensure(
            (spec.accepted.is_empty() || shared::digest(&spec.accepted))
                && (spec.import_receipt.is_empty() || shared::digest(&spec.import_receipt)),
            BAD,
        )?;
        if let Some(p) = &spec.profile {
            p.validate()?;
        }
        let names = spec.policies();
        // Custom groups have their own cap below. The four legacy selectors
        // are always present in policies(), even if no custom group uses them.
        let reserved = if spec.proxy_groups.is_some() {
            POLICIES.len()
        } else {
            0
        };
        ensure(
            names.len() - reserved <= 64
                && names
                    .iter()
                    .map(|n| n.to_lowercase())
                    .collect::<BTreeSet<_>>()
                    .len()
                    == names.len(),
            BAD,
        )?;
        ensure(
            spec.proxy_groups.as_ref().map_or(
                spec.group_defaults.is_none() && spec.group_subscription.is_none(),
                |g| g.len() <= 64 && g.iter().map(|g| g.members.len()).sum::<usize>() <= 1024,
            ),
            BAD,
        )?;
        projects::validate(&spec)?;
        publication::validate(&spec)?;
        if spec.profile.is_some() {
            policy::validate(&spec)?;
        }
        Ok(spec)
    }
}
#[cfg(test)]
mod tests;
