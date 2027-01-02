//! Data-only templates. A file is explicitly supplied by an operator, never fetched by Hub.
use super::*;
use serde::{Deserialize, Serialize};
#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields, default)]
pub struct Profile {
    pub dns: Option<Resolvers>,
    pub source: String,
    pub revision: String,
    pub license: String,
    pub digest: String,
    pub exceptions: Vec<Inline>,
    pub guards: Vec<Inline>,
    pub bypass: Vec<Inline>,
    pub before: Vec<Inline>,
    pub after: Vec<Inline>,
    pub early_code: String,
    pub reject_conditions: Vec<String>,
    pub direct_conditions: Vec<String>,
    pub ads: String,
    pub resolve: String,
    pub filter: Vec<String>,
    pub inline: Vec<String>,
    pub inherit: Vec<String>,
    pub inherited_members: Vec<String>,
    pub omit: BTreeMap<String, Vec<String>>,
    pub defaults: BTreeMap<String, String>,
    pub literal_wildcards: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Resolvers {
    pub direct: Vec<String>,
    pub remote: Vec<String>,
}
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Inline {
    pub condition: String,
    pub target: String,
    #[serde(default)]
    pub udp: bool,
    #[serde(default)]
    pub udp_only: bool,
}
impl Inline {
    pub fn lines(&self, mi: bool) -> Vec<String> {
        if self.udp_only {
            return vec![render::udp(mi, &self.condition)];
        }
        let general = format!("{},{}", self.condition, self.target);
        if self.udp {
            vec![render::udp(mi, &self.condition), general]
        } else {
            vec![general]
        }
    }
}
fn condition(s: &str) -> Result<()> {
    ensure(
        matches!(
            s.split(',').next(),
            Some("DOMAIN" | "DOMAIN-SUFFIX" | "DOMAIN-KEYWORD")
        ) && native::canonical(s)? == s,
        BAD,
    )
}
impl Profile {
    pub fn validate(&self) -> Result<()> {
        if let Some(dns) = &self.dns {
            for set in [&dns.direct, &dns.remote] {
                ensure((1..=8).contains(&set.len()), BAD)?;
                for s in set {
                    let v = s.strip_suffix("#proxy").unwrap_or(s);
                    let authority = v
                        .strip_prefix("https://")
                        .or_else(|| v.strip_prefix("tls://"))
                        .ok_or(BAD)?;
                    ensure(
                        authority.len() <= 256
                            && authority
                                .bytes()
                                .all(|b| b.is_ascii_alphanumeric() || b"-.:/".contains(&b))
                            && !authority.starts_with('/')
                            && authority.contains('.'),
                        BAD,
                    )?;
                }
            }
        }
        for s in [&self.source, &self.revision, &self.license] {
            ensure(path_allowed(s) && !s.contains(".."), BAD)?;
        }
        ensure(self.digest.is_empty() || shared::digest(&self.digest), BAD)?;
        for items in [
            &self.guards,
            &self.exceptions,
            &self.bypass,
            &self.before,
            &self.after,
        ] {
            ensure(items.len() <= 64, BAD)?;
            for item in items {
                ensure(target(&item.target), BAD)?;
                if let Some(port) = item.condition.strip_prefix("DST-PORT,") {
                    ensure(
                        port.parse::<u16>().is_ok_and(|v| v > 0) && item.udp_only,
                        BAD,
                    )?;
                } else {
                    condition(&item.condition)?;
                }
                ensure(!item.udp_only || item.target == "REJECT", BAD)?;
            }
        }
        ensure(
            self.exceptions.len() <= 32
                && self
                    .exceptions
                    .iter()
                    .all(|i| i.condition.starts_with("DOMAIN,") && !i.udp_only && !i.udp),
            BAD,
        )?;
        for v in [&self.reject_conditions, &self.direct_conditions] {
            ensure(v.len() <= 64, BAD)?;
            for s in v {
                condition(s)?;
            }
        }
        for name in self
            .inherit
            .iter()
            .chain(self.omit.keys())
            .chain([&self.ads, &self.resolve])
        {
            ensure(name.is_empty() || path_allowed(name), BAD)?;
        }
        for conditions in self.omit.values() {
            for s in conditions {
                condition(s)?;
            }
        }
        for (k, v) in &self.defaults {
            ensure(
                policy_name(k)
                    && target(v)
                    && (k != "Default"
                        || REGIONS.contains(&v.as_str())
                        || matches!(v.as_str(), "DIRECT" | "REJECT")),
                BAD,
            )?;
            let mut next = v;
            let mut seen = BTreeSet::from([k]);
            while let Some(n) = self.defaults.get(next) {
                ensure(seen.insert(next), BAD)?;
                next = n;
            }
        }
        ensure(
            self.literal_wildcards
                .iter()
                .all(|s| finite::expand(s).is_some()),
            BAD,
        )
    }
}
pub fn read(v: &V) -> Result<Spec> {
    let file = &v["package"];
    let digest = hash(file["payload"].to_string());
    ensure(
        v["confirmed"] == true
            && file["schema"] == 1
            && file["sha256"] == digest
            && v["expected"] == digest
            && file.as_object().is_some_and(|o| o.len() == 3),
        BAD,
    )?;
    let mut spec = Spec::parse(&file["payload"])?;
    let profile = spec.profile.as_mut().ok_or(BAD)?;
    ensure(
        profile.digest.is_empty()
            && spec.conversions.is_empty()
            && spec.decisions.is_empty()
            && spec.resolutions.is_empty()
            && spec.accepted.is_empty()
            && spec.import_receipt.is_empty()
            && !spec.terminal_coverage
            && spec.policy.as_ref().is_none_or(|p| p.excluded.is_empty()),
        BAD,
    )?;
    profile.digest = digest;
    let ids = v["bindings"].as_array().ok_or(BAD)?;
    ensure(ids.len() == spec.sources.len(), BAD)?;
    let project = spec.project_source;
    for (s, i) in spec.sources.iter_mut().zip(ids) {
        let id = i.as_i64().ok_or(BAD)?;
        if Some(s.id) == project {
            spec.project_source = Some(id);
        }
        s.id = id;
    }
    Spec::parse(&json!(spec))
}

#[test]
fn udp_exceptions_precede_general_routes_on_both_clients() {
    let mut rule = Inline {
        condition: "DOMAIN-SUFFIX,example.com".into(),
        target: "Apple".into(),
        udp: true,
        udp_only: false,
    };
    let general = "DOMAIN-SUFFIX,example.com,Apple".to_string();
    assert_eq!(
        rule.lines(true),
        [render::udp(true, &rule.condition), general.clone()]
    );
    assert_eq!(
        rule.lines(false),
        [render::udp(false, &rule.condition), general.clone()]
    );
    rule.udp = false;
    assert_eq!(rule.lines(true), [general]);
    rule.udp_only = true;
    assert_eq!(rule.lines(true), [render::udp(true, &rule.condition)]);
}
