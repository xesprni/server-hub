//! A plan owns its order, transport roles and reviewed exclusions. Never infer
//! client policy from a source name or from the current contents of a release.
use super::*;
use combine::Batch;
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Policy {
    pub order: Vec<String>,
    pub reject: Vec<String>,
    pub direct: Vec<String>,
    pub early: Vec<String>,
    #[serde(default)]
    pub excluded: BTreeSet<String>,
}

pub fn validate(spec: &Spec) -> Result<()> {
    let profile = spec.profile();
    let ads = profile.ads.as_str();
    let Some(p) = &spec.policy else { return Ok(()) };
    ensure(
        spec.variants
            && spec.template
            && !spec.reject_quic
            && spec.sources.len() == 2
            && spec
                .sources
                .iter()
                .any(|s| Some(s.id) == spec.project_source)
            && spec.decisions.is_empty()
            && spec.conversions.is_empty()
            && p.excluded.len() <= 512
            && p.excluded.iter().all(|s| shared::digest(s))
            && (spec.client == "shadowrocket" || p.excluded.is_empty()),
        BAD,
    )?;
    let mut keys = BTreeSet::new();
    for s in &spec.sources {
        for item in s.items.iter().filter(|i| i.enabled) {
            ensure(
                keys.insert(item.path.clone())
                    && (item.path == ads) == (item.target == "Advertising")
                    && (Some(s.id) == spec.project_source)
                        != (item.path.starts_with("geoip/classical/")
                            || item.path.starts_with("geosite/classical/")),
                BAD,
            )?;
        }
    }
    for d in spec.definitions.iter().filter(|d| d.enabled) {
        keys.insert(format!("project:{}", d.code));
    }
    ensure(
        p.order.len() == keys.len() && p.order.iter().cloned().collect::<BTreeSet<_>>() == keys,
        conflict("policy order changed"),
    )?;
    ensure(
        spec.client != "mihomo" || p.order.first().is_some_and(|s| s == ads),
        BAD,
    )?;
    let mut seen = BTreeSet::new();
    ensure(
        !p.reject.is_empty()
            && !p.direct.is_empty()
            && p.reject
                .iter()
                .chain(&p.direct)
                .all(|k| k != ads && keys.contains(k) && seen.insert(k)),
        conflict("missing transport role"),
    )?;
    let priority = spec
        .definitions
        .iter()
        .find(|d| d.code == spec.profile().early_code)
        .ok_or(BAD)?;
    ensure(
        p.early.len() <= 128
            && p.early.iter().all(|s| {
                (s.starts_with("DOMAIN,") || s.starts_with("DOMAIN-SUFFIX,"))
                    && priority.extra.contains(s)
            }),
        conflict("project selection changed"),
    )
}

// Keep policy inputs intact across roles. A condition already used by an
// earlier TCP provider may still be decisive in a UDP branch.
pub fn arrange(spec: &Spec, batches: Vec<Batch>) -> Result<Vec<Batch>> {
    let Some(p) = &spec.policy else {
        return Ok(batches);
    };
    let (mut out, rest): (Vec<_>, Vec<_>) = batches.into_iter().partition(|b| b.source == -3);
    let ads = spec.profile().ads.as_str();
    let mut sets = BTreeMap::new();
    for mut b in rest {
        if b.source == -1 {
            b.path = format!("project:{}", b.path);
        }
        ensure(sets.insert(b.path.clone(), b).is_none(), BAD)?;
    }
    if let Some(ads) = sets.remove(ads) {
        out.push(ads);
    }
    let priority = spec
        .definitions
        .iter()
        .find(|d| d.code == spec.profile().early_code)
        .ok_or(BAD)?;
    if !p.early.is_empty() {
        out.push(Batch {
            lineage: String::new(),
            source: -4,
            name: spec.profile().early_code.clone(),
            path: spec.profile().early_code.clone(),
            target: priority.target.clone(),
            version: String::new(),
            commit: String::new(),
            payload: p
                .early
                .iter()
                .map(|v| native::canonical(v))
                .collect::<Result<Vec<_>>>()?
                .join("\n"),
            reason: String::new(),
        });
    }
    for key in p.order.iter().filter(|k| k.as_str() != ads) {
        let mut b = sets.remove(key).ok_or(MISSING)?;
        let mut inline = vec![];
        if key
            .strip_prefix("project:")
            .is_some_and(|name| spec.profile().inline.iter().any(|x| x == name))
        {
            let (ip, other): (Vec<_>, Vec<_>) =
                b.payload.lines().partition(|s| s.starts_with("IP-"));
            inline = ip.into_iter().map(str::to_owned).collect();
            b.payload = other.join("\n");
        }
        if !inline.is_empty() {
            let extra = Batch {
                source: -5,
                lineage: b.lineage.clone(),
                name: b.name.clone(),
                path: key.clone(),
                target: b.target.clone(),
                version: b.version.clone(),
                commit: b.commit.clone(),
                payload: inline.join("\n"),
                reason: String::new(),
            };
            out.push(b);
            out.push(extra);
        } else {
            out.push(b);
        }
    }
    ensure(sets.is_empty(), BAD)?;
    Ok(out)
}
