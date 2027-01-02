//! Full configurations retain complete predicate sets. Independent exports
//! flatten them separately. Sharing the flattened stream here would lose
//! predicates needed by overlapping OR expressions and by PASS.
use super::*;
use combine::{Batch, Segment};
#[derive(Clone)]
pub struct Bundle {
    pub sets: Vec<Segment>,
    prefix: Vec<String>,
    early: Vec<String>,
    inline: BTreeMap<String, Vec<String>>,
}
fn action(mi: bool, line: &str, target: &str) -> String {
    let ip = line.starts_with("IP-");
    let line = if mi {
        line.into()
    } else {
        line.replacen("IP-CIDR6,", "IP6-CIDR,", 1)
    };
    format!("{line},{target}{}", if ip { ",no-resolve" } else { "" })
}
impl Bundle {
    pub(super) fn linked(
        spec: &Spec,
        sets: Vec<Segment>,
        observed: &BTreeMap<String, Vec<String>>,
    ) -> Result<Self> {
        let mi = spec.client == "mihomo";
        let mut prefix = vec![];
        for rule in spec
            .rules
            .iter()
            .chain(&spec.additions)
            .filter(|r| r.enabled)
        {
            prefix.push(action(mi, &rule.condition(true), &rule.target));
        }
        let distribution = spec.distribution.as_ref().ok_or(BAD)?;
        for rule in &distribution.profile.guards {
            prefix.extend(rule.lines(mi));
        }
        for r in &distribution.profile.exceptions {
            prefix.push(render::udp(mi, &r.condition));
            prefix.push(action(mi, &r.condition, &r.target));
        }
        let mut inline = BTreeMap::new();
        for s in &sets {
            let rows = distribution
                .addresses
                .get(&s.path)
                .into_iter()
                .flatten()
                .chain(observed.get(&s.path).into_iter().flatten());
            inline.insert(
                s.path.clone(),
                rows.map(|line| action(mi, line, &s.target)).collect(),
            );
        }
        Ok(Self {
            sets,
            prefix,
            early: vec![],
            inline,
        })
    }
    pub fn build(spec: &Spec, batches: &[Batch]) -> Result<Self> {
        let mi = spec.client == "mihomo";
        let mut bundle = Self {
            sets: vec![],
            prefix: vec![],
            early: vec![],
            inline: BTreeMap::new(),
        };
        for b in batches {
            let lines = b.payload.lines().map(str::to_owned).collect::<Vec<_>>();
            ensure(!lines.is_empty(), conflict("empty policy set"))?;
            match b.source {
                -2 | -1 if b.version.is_empty() => {
                    for line in lines {
                        bundle.prefix.push(action(mi, &line, &b.target));
                    }
                }
                -3 => { /* Telemetry comes after the two privacy guards. */ }
                -4 => {
                    for line in lines {
                        bundle.early.push(action(mi, &line, &b.target));
                    }
                }
                -5 => {
                    for line in lines {
                        bundle
                            .inline
                            .entry(b.path.clone())
                            .or_default()
                            .push(action(mi, &line, &b.target));
                    }
                }
                _ => bundle.sets.push(Segment {
                    source: b.source,
                    path: b.path.clone(),
                    target: b.target.clone(),
                    resolve: super::publication::resolve_ips(
                        b.path != spec.profile().resolve,
                        &lines,
                    ),
                    lines,
                }),
            }
        }
        for rule in &spec.profile().guards {
            bundle.prefix.extend(rule.lines(mi));
        }
        for b in batches.iter().filter(|b| b.source == -3) {
            bundle.prefix.push(render::udp(mi, &b.payload));
            bundle.prefix.push(action(mi, &b.payload, &b.target));
        }
        Ok(bundle)
    }

    pub fn rules(&self, spec: &Spec, names: &[String]) -> Result<Vec<String>> {
        let p = spec.policy.as_ref().ok_or(BAD)?;
        let mi = spec.client == "mihomo";
        ensure(self.sets.len() == names.len(), BAD)?;
        let lookup = self
            .sets
            .iter()
            .zip(names)
            .map(|(s, n)| {
                let flag = if mi && !s.resolve { ",no-resolve" } else { "" };
                (&s.path, (n, flag))
            })
            .collect::<BTreeMap<_, _>>();
        let mut out = self.prefix.clone();
        let profile = spec.profile();
        if let Some((n, _)) = lookup.get(&profile.ads) {
            let target = self
                .sets
                .iter()
                .find(|s| s.path == profile.ads)
                .ok_or(BAD)?;
            out.push(format!("RULE-SET,{n},{}", target.target));
        }
        for r in &profile.bypass {
            out.extend(r.lines(mi));
        }
        let network = if mi { "NETWORK,udp" } else { "PROTOCOL,UDP" };
        let reject = if mi { "REJECT" } else { "REJECT-NO-DROP" };
        let branch = |paths: &[String]| -> Result<Vec<String>> {
            paths
                .iter()
                .map(|k| {
                    let (name, flag) = lookup.get(k).ok_or(conflict("missing transport role"))?;
                    Ok(format!("(RULE-SET,{name}{flag})"))
                })
                .collect()
        };
        let mut deny = branch(&p.reject)?;
        deny.extend(profile.reject_conditions.iter().map(|s| format!("({s})")));
        let mut allow = profile
            .direct_conditions
            .iter()
            .map(|s| format!("({s})"))
            .collect::<Vec<_>>();
        allow.extend(branch(&p.direct)?);
        for (conditions, dest) in [(deny, reject), (allow, "DIRECT")] {
            out.push(format!(
                "AND,(({network}),(DST-PORT,443),(OR,({}))),{dest}",
                conditions.join(",")
            ));
        }
        out.push(render::udp(mi, "DST-PORT,443"));
        for r in &profile.before {
            out.extend(r.lines(mi));
        }
        out.extend(self.early.clone());
        for r in &profile.after {
            out.extend(r.lines(mi));
        }
        for s in self.sets.iter().filter(|s| s.path != profile.ads) {
            if spec.distribution.is_some()
                && spec
                    .sources
                    .iter()
                    .flat_map(|source| &source.items)
                    .any(|item| item.path == s.path && !item.enabled)
            {
                continue;
            }
            let (n, flag) = lookup[&s.path];
            out.push(format!("RULE-SET,{n},{}{flag}", s.target));
            if let Some(ip) = self.inline.get(&s.path) {
                out.extend(ip.iter().cloned());
            }
        }
        Ok(out)
    }

    pub fn preview(&self, spec: &Spec) -> Result<V> {
        let aliases = self
            .sets
            .iter()
            .enumerate()
            .map(|(i, _)| format!("set-{i}"))
            .collect::<Vec<_>>();
        let mut rules = self.rules(spec, &aliases)?;
        rules.push(if spec.client == "mihomo" {
            format!("MATCH,{}", spec.terminal)
        } else {
            format!("FINAL,{},dns-failed", spec.terminal)
        });
        let sets=self.sets.iter().zip(aliases).map(|(s,name)|json!({"name":name,"path":s.path,"source":s.source,"count":s.lines.len(),"digest":hash(s.lines.join("\n"))})).collect::<Vec<_>>();
        Ok(json!({"rules":rules,"sets":sets}))
    }
}
