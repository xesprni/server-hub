//! Compile ordered, local providers from the current native source versions.
mod bindings;
mod shadow;
use super::*;
pub use bindings::{Extra, Provider, providers, resolve_ips};
use combine::{Compiled, Segment};
use serde::{Deserialize, Serialize};
pub(super) mod settings;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Distribution {
    #[serde(default)]
    pub terminal_set: String,
    pub profile: package::Profile,
    pub aliases: BTreeMap<String, String>,
    #[serde(default)]
    pub extra: BTreeMap<String, Extra>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub combine: BTreeMap<String, Vec<Extra>>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub select_subscription: bool,
    pub dns: Vec<String>,
    pub no_resolve: Vec<String>,
    pub addresses: BTreeMap<String, Vec<String>>,
}

pub(super) fn validate(spec: &Spec) -> Result<()> {
    if spec.module_exceptions.is_none() && spec.distribution.is_none() {
        return Ok(());
    }
    ensure(
        spec.profile.is_none()
            && spec.import_receipt.is_empty()
            && !spec.variants
            && !spec.template
            && !spec.telemetry
            && !spec.terminal_coverage
            && spec.definitions.is_empty()
            && spec.project_source.is_none()
            && !spec.reject_quic
            && spec.decisions.is_empty()
            && spec.conversions.is_empty()
            && spec.accepted.is_empty(),
        BAD,
    )?;
    if let Some(exceptions) = &spec.module_exceptions {
        ensure(
            spec.client == "shadowrocket"
                && spec.distribution.is_none()
                && spec.policy.is_none()
                && spec.proxy_groups.is_none()
                && spec.rules.is_empty()
                && spec.additions.is_empty()
                && spec.sources.len() == 1
                && spec.sources[0].items.len() == 1
                && spec.sources[0].items[0].target == "REJECT"
                && (1..=32).contains(&exceptions.len()),
            BAD,
        )?;
        for condition in exceptions {
            ensure(
                condition.starts_with("DOMAIN,") && native::canonical(condition)? == *condition,
                BAD,
            )?;
        }
        return Ok(());
    }
    let d = spec.distribution.as_ref().ok_or(BAD)?;
    let policy = spec.policy.as_ref().ok_or(BAD)?;
    d.profile.validate()?;
    bindings::validate_unions(spec, d)?;
    ensure(
        d.extra.len() <= 64
            && (d.extra.is_empty() || spec.client == "mihomo")
            && d.extra.iter().all(|(name, path)| {
                path_allowed(name)
                    && !name.contains('/')
                    && !d.aliases.values().any(|alias| alias == name)
                    && !path.inline()
                    && path.valid(spec)
            }),
        BAD,
    )?;
    ensure(
        spec.proxy_groups.is_some()
            && policy.excluded.is_empty()
            && policy.early.is_empty()
            && d.profile.dns.is_some()
            && d.profile.after.is_empty()
            && !policy.reject.is_empty()
            && !policy.direct.is_empty()
            && (d.dns.is_empty() || spec.client == "mihomo"),
        BAD,
    )?;
    let mut keys = BTreeSet::new();
    for item in spec.sources.iter().flat_map(|s| &s.items) {
        ensure(
            keys.insert(&item.path)
                && item.target != "Advertising"
                && (item.enabled
                    || !policy.reject.contains(&item.path)
                        && !policy.direct.contains(&item.path)
                        && !d.dns.contains(&item.path)
                        && item.path != d.terminal_set
                        && item.path != d.profile.ads),
            BAD,
        )?;
    }
    ensure(
        policy.order.len() + d.dns.len() == keys.len()
            && policy.order.iter().chain(&d.dns).collect::<BTreeSet<_>>() == keys
            && d.aliases.keys().collect::<BTreeSet<_>>() == keys
            && d.aliases.values().collect::<BTreeSet<_>>().len() == keys.len()
            && d.aliases
                .values()
                .all(|s| path_allowed(s) && !s.contains('/')),
        conflict("policy order changed"),
    )?;
    if !d.terminal_set.is_empty() {
        ensure(
            policy.order.last() == Some(&d.terminal_set)
                && !policy.direct.contains(&d.terminal_set)
                && !policy.reject.contains(&d.terminal_set)
                && spec
                    .sources
                    .iter()
                    .flat_map(|s| &s.items)
                    .any(|i| i.path == d.terminal_set && i.target == spec.terminal),
            conflict("terminal coverage must match final route"),
        )?;
    }
    let mut roles = BTreeSet::new();
    ensure(
        policy
            .reject
            .iter()
            .chain(&policy.direct)
            .all(|p| policy.order.contains(p) && p != &d.profile.ads && roles.insert(p))
            && d.no_resolve.iter().all(|p| policy.order.contains(p))
            && (d.profile.ads.is_empty() || policy.order.first() == Some(&d.profile.ads)),
        BAD,
    )?;
    for (path, lines) in &d.addresses {
        ensure(policy.order.contains(path) && lines.len() <= 128, BAD)?;
        for line in lines {
            ensure(
                line.starts_with("IP-") && native::canonical(line)? == *line,
                BAD,
            )?;
        }
    }
    Ok(())
}

pub struct Input {
    pub source: i64,
    pub commit: String,
    pub name: String,
    pub version: String,
    pub payload: String,
}
pub struct Inputs {
    pub addresses: BTreeMap<String, Vec<String>>,
    pub rows: BTreeMap<String, Input>,
    pub pending: Vec<i64>,
}
#[derive(Clone, Default)]
pub struct Layout {
    bundle: Option<bundle::Bundle>,
    names: Vec<String>,
}
impl Layout {
    pub fn rules(&self, spec: &Spec, urls: &[String], providers: &mut V) -> Result<Vec<String>> {
        let bundle = self.bundle.as_ref().ok_or(BAD)?;
        ensure(urls.len() == self.names.len(), BAD)?;
        if spec.client == "mihomo" {
            let d = spec.distribution.as_ref().ok_or(BAD)?;
            for (i, (id, url)) in self.names.iter().zip(urls).enumerate() {
                let behavior = if (bundle.sets.len()..bundle.sets.len() + d.dns.len()).contains(&i)
                {
                    "domain"
                } else {
                    "classical"
                };
                providers[id] = json!({"type":"http","format":"yaml","behavior":behavior,"interval":86400,
                    "url":url,"path":format!("./rules/{id}.yaml"),"proxy":"DIRECT"});
            }
            bundle.rules(spec, &self.names[..bundle.sets.len()])
        } else {
            bundle.rules(spec, urls)
        }
    }
}

impl Input {
    pub(in crate::routing) fn lines(
        &self,
        spec: &Spec,
        path: &str,
        dns: bool,
        widened: &mut usize,
    ) -> Result<Vec<String>> {
        let key = if dns {
            path.strip_prefix("dns/").ok_or(BAD)?
        } else {
            path
        };
        let omitted = spec.profile().omit.get(key);
        let mut lines = vec![];
        for rule in self.payload.lines().filter(|r| !r.trim().is_empty()) {
            if omitted.is_some_and(|list| list.iter().any(|s| s == rule)) {
                continue;
            }
            if !dns {
                lines.push(rule.to_owned());
            } else if let Some(name) = rule.strip_prefix("DOMAIN-SUFFIX,") {
                lines.push(format!("+.{name}"));
            } else if let Some(name) = rule.strip_prefix("DOMAIN,") {
                lines.push(name.into());
            }
        }
        if spec.client == "shadowrocket" {
            let terminal = spec
                .distribution
                .as_ref()
                .is_some_and(|d| d.terminal_set == path);
            let (converted, changes) = shadow::convert(lines, terminal)?;
            lines = converted;
            *widened += changes;
        }
        ensure(!lines.is_empty(), conflict("empty policy set"))?;
        Ok(lines)
    }
}
pub fn compile(spec: &Spec, inputs: Inputs) -> Result<Compiled> {
    let mut report = json!({"valid":true,"original":0,"effective":0,"duplicates":0,"adaptations":{"obsolete":0,"expanded":0,"covered":0,"terminal":0,"reviewed":0,
        "pending":[],"excluded":[],"replacements":[]},"parts":[],"trace":[],"errors":[],"conflicts":[],"unresolved":0,"unsupported":0});
    let mut layout = Layout::default();
    let mut groups = vec![];
    let mut widened = 0;
    if !inputs.pending.is_empty() {
        report["pendingSources"] = json!(inputs.pending);
    } else if spec.module_exceptions.is_some() {
        let (path, b) = inputs.rows.first_key_value().ok_or(BAD)?;
        let lines = b.lines(spec, path, false, &mut widened)?;
        report["original"] = json!(b.payload.lines().count());
        report["effective"] = json!(lines.len());
        groups.push(Segment {
            source: b.source,
            path: path.clone(),
            target: "REJECT".into(),
            resolve: false,
            lines,
        });
    } else {
        let d = spec.distribution.as_ref().ok_or(BAD)?;
        let policy = spec.policy.as_ref().ok_or(BAD)?;
        let mut counts = vec![];
        let mut sets = vec![];
        let mut rules = 0;
        let mut bytes = 0;
        let main = policy
            .order
            .iter()
            .chain(&d.dns)
            .map(|p| (&d.aliases[p], p));
        for (index, (name, path)) in main
            .map(|(n, p)| (n, p.as_str()))
            .chain(d.extra.iter().map(|(n, x)| (n, x.path())))
            .enumerate()
        {
            let b = inputs.rows.get(name).ok_or(MISSING)?;
            let target = spec
                .sources
                .iter()
                .flat_map(|s| &s.items)
                .find(|x| index < policy.order.len() + d.dns.len() && x.path == path)
                .map_or("DIRECT", |item| &item.target);
            let lines = b.lines(
                spec,
                path,
                (policy.order.len()..policy.order.len() + d.dns.len()).contains(&index),
                &mut widened,
            )?;
            rules += lines.len();
            bytes += lines.iter().map(|s| s.len() + 1).sum::<usize>();
            ensure(rules <= 350_000 && bytes <= 32 << 20, BAD)?;
            let segment = Segment {
                source: b.source,
                path: path.to_string(),
                target: target.into(),
                lines: vec![],
                resolve: resolve_ips(
                    index < policy.order.len() && d.no_resolve.iter().any(|s| s == path),
                    &lines,
                ),
            };
            if index < policy.order.len() {
                sets.push(segment.clone());
            }
            counts.push(json!({"name":name,"path":path,"source":b.source,"count":lines.len()}));
            report["parts"].as_array_mut().ok_or(DOWN)?.push(json!({"choice":name,"index":index,"source":b.source,"name":b.name,
                "version":b.version,"commit":b.commit,"path":path,"target":target,"original":b.payload.lines().count(),"effective":lines.len()}));
            layout.names.push(name.clone());
            groups.push(Segment { lines, ..segment });
        }
        let bundle = bundle::Bundle::linked(spec, sets, &inputs.addresses)?;
        let mut lines = bundle.rules(spec, &layout.names[..policy.order.len()])?;
        lines.push(if spec.client == "mihomo" {
            format!("MATCH,{}", spec.terminal)
        } else {
            format!("FINAL,{},dns-failed", spec.terminal)
        });
        report["policy"] = json!({"rules":lines,"sets":counts});
        report["segments"] = json!(groups.len());
        report["original"] = json!(
            inputs
                .rows
                .values()
                .map(|b| b.payload.lines().count())
                .sum::<usize>()
        );
        report["effective"] = json!(rules);
        layout.bundle = Some(bundle);
    }
    report["widened"] = json!(widened);
    Ok(Compiled {
        published: Some(layout),
        groups,
        report,
        bundle: None,
    })
}

#[cfg(test)]
mod audit;
