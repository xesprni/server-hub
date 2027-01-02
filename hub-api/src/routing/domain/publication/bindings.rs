//! One resolver for preview, signed children, and rights checks. Old string
//! extras remain byte-for-byte readable. Never guess between two candidates.
use super::*;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(untagged, deny_unknown_fields)]
pub enum Extra {
    Legacy(String),
    Bound {
        #[serde(rename = "sourceId")]
        source_id: i64,
        path: String,
        #[serde(default, skip_serializing_if = "String::is_empty")]
        pin: String,
        #[serde(default, skip_serializing_if = "std::ops::Not::not")]
        inline: bool,
    },
}
impl Extra {
    pub fn path(&self) -> &str {
        match self {
            Self::Legacy(p) | Self::Bound { path: p, .. } => p,
        }
    }
    pub fn pin(&self) -> &str {
        match self {
            Self::Legacy(_) => "",
            Self::Bound { pin, .. } => pin,
        }
    }
    pub fn inline(&self) -> bool {
        matches!(self, Self::Bound { inline: true, .. })
    }
    pub fn uses(&self, id: i64) -> bool {
        matches!(self,Self::Bound{source_id,..} if *source_id==id)
    }
    pub fn valid(&self, spec: &Spec) -> bool {
        path_allowed(self.path())
            && (self.pin().is_empty() || shared::digest(self.pin()))
            && (matches!(self, Self::Legacy(_)) || spec.sources.iter().any(|s| self.uses(s.id)))
    }
    fn source(&self, sources: &[Source]) -> Result<i64> {
        if let Self::Bound { source_id, .. } = self {
            return Ok(*source_id);
        }
        let adapter = if self.path().starts_with("local/") {
            "v2fly"
        } else {
            "meta"
        };
        let mut candidates = sources.iter().filter(|s| s.origin.adapter == adapter);
        let s = candidates.next().ok_or(MISSING)?;
        ensure(
            candidates.next().is_none(),
            conflict("bind extra to one source"),
        )?;
        Ok(s.id)
    }
}

pub(super) fn validate_unions(spec: &Spec, d: &Distribution) -> Result<()> {
    ensure(d.combine.values().map(Vec::len).sum::<usize>() <= 128, BAD)?;
    for (alias, inputs) in &d.combine {
        let primary = d
            .aliases
            .iter()
            .find(|(_, name)| *name == alias)
            .ok_or(BAD)?
            .0;
        let mut seen = BTreeSet::new();
        let id = spec
            .sources
            .iter()
            .find(|sel| sel.items.iter().any(|item| item.path == *primary))
            .ok_or(BAD)?
            .id;
        seen.insert((
            id,
            if d.dns.contains(primary) {
                primary.strip_prefix("dns/").ok_or(BAD)?
            } else {
                primary
            },
        ));
        ensure(!inputs.is_empty(), BAD)?;
        for input in inputs {
            let Extra::Bound {
                source_id, path, ..
            } = input
            else {
                return Err(BAD);
            };
            ensure(
                !input.inline()
                    || (spec
                        .policy
                        .as_ref()
                        .is_some_and(|p| p.order.contains(primary))
                        && primary != &d.profile.ads),
                BAD,
            )?;
            ensure(input.valid(spec) && seen.insert((*source_id, path)), BAD)?;
        }
    }
    Ok(())
}

pub struct Part<'a> {
    pub source: i64,
    pub physical: &'a str,
    pub pin: &'a str,
    pub inline: bool,
}
pub struct Provider<'a> {
    pub alias: &'a str,
    pub source: i64,
    pub path: &'a str,
    pub physical: &'a str,
    pub pin: &'a str,
    pub target: &'a str,
    pub dns: bool,
    pub no_resolve: bool,
    additions: &'a [Extra],
}

impl<'a> Provider<'a> {
    pub fn parts(&self) -> impl Iterator<Item = Part<'a>> {
        std::iter::once(Part {
            source: self.source,
            physical: self.physical,
            pin: self.pin,
            inline: false,
        })
        .chain(self.additions.iter().map(|x| match x {
            Extra::Bound {
                source_id,
                path,
                pin,
                inline,
            } => Part {
                inline: *inline,
                source: *source_id,
                physical: path,
                pin,
            },
            Extra::Legacy(_) => unreachable!("validated union"),
        }))
    }
    pub fn merged(&self) -> bool {
        self.additions.iter().any(|x| !x.inline())
    }
}

pub fn providers<'a>(spec: &'a Spec, sources: &[Source]) -> Result<Vec<Provider<'a>>> {
    let mut out = vec![];
    if spec.module_exceptions.is_some() {
        let s = &spec.sources[0];
        let item = &s.items[0];
        out.push(Provider {
            alias: &item.path,
            source: s.id,
            path: &item.path,
            physical: &item.path,
            pin: &item.pin,
            target: "REJECT",
            dns: false,
            no_resolve: false,
            additions: &[],
        });
        return Ok(out);
    }
    let d = spec.distribution.as_ref().ok_or(BAD)?;
    let items = spec
        .sources
        .iter()
        .flat_map(|s| s.items.iter().map(|i| (i.path.as_str(), (s.id, i))))
        .collect::<BTreeMap<_, _>>();
    for path in spec.policy.as_ref().ok_or(BAD)?.order.iter().chain(&d.dns) {
        let (source, item) = *items.get(path.as_str()).ok_or(BAD)?;
        let dns = d.dns.contains(path);
        let physical = if dns {
            path.strip_prefix("dns/").ok_or(BAD)?
        } else {
            path
        };
        out.push(Provider {
            alias: &d.aliases[path],
            source,
            path,
            physical,
            pin: &item.pin,
            target: &item.target,
            dns,
            no_resolve: d.no_resolve.contains(path),
            additions: d.combine.get(&d.aliases[path]).map_or(&[], Vec::as_slice),
        });
    }
    for (alias, x) in &d.extra {
        let source = x.source(sources)?;
        out.push(Provider {
            alias,
            source,
            path: x.path(),
            physical: x.path(),
            pin: x.pin(),
            target: "DIRECT",
            dns: false,
            no_resolve: false,
            additions: &[],
        });
    }
    Ok(out)
}

pub fn resolve_ips(request_no_resolve: bool, lines: &[String]) -> bool {
    !request_no_resolve
        || lines.is_empty()
        || !lines
            .iter()
            .all(|row| row.starts_with("IP-") || row.starts_with("IP6-"))
}

#[test]
fn material_controls_no_resolve() {
    let ip = vec!["IP-CIDR,10.0.0.0/8".into(), "IP6-CIDR,::1/128".into()];
    assert!(resolve_ips(false, &ip));
    assert!(!resolve_ips(true, &ip));
    assert!(resolve_ips(true, &[]));
    assert!(resolve_ips(true, &["DOMAIN,example.com".into()]));
}
#[test]
fn same_path_separate_sources_and_legacy() {
    let mut value = shared::routing::plan::build(true, &shared::routing::plan::sample_ids());
    let d = &mut value["distribution"];
    d["extra"] = json!({"a":{"sourceId":1,"path":"shared"},"b":{"sourceId":100,"path":"shared"}});
    value["sources"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":100,"items":[]}));
    let spec = Spec::parse(&value).unwrap();
    let all = providers(&spec, &[]).unwrap();
    assert_eq!(all[all.len() - 2].source, 1);
    assert_eq!(all.last().unwrap().source, 100);
    value["distribution"]["extra"]["b"]["sourceId"] = json!(101);
    assert!(Spec::parse(&value).is_err());
    value["sources"].as_array_mut().unwrap().pop();
    value["distribution"]["extra"] = json!({"extra":"local/legacy"});
    let spec = Spec::parse(&value).unwrap();
    assert_eq!(
        json!(spec)["distribution"]["extra"]["extra"],
        "local/legacy"
    );
}
