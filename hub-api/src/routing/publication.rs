//! Resolve authorized material once per version/path, even when both DNS
//! and routing use it. The cold child and the parent use the same union.
use super::*;
use domain::{
    Source, Spec,
    publication::{self, Input, Provider},
};
use std::collections::{BTreeMap, HashSet};

type Rows = BTreeMap<(String, String), (String, String)>;
pub(super) fn source(sources: &[Source], id: i64) -> Result<&Source> {
    sources.iter().find(|s| s.id == id).ok_or(MISSING)
}
pub(super) async fn read(
    tx: &Tx,
    providers: &[Provider<'_>],
    sources: &[Source],
    content: bool,
    parent: bool,
) -> Result<Rows> {
    let mut requests = BTreeMap::<String, Vec<String>>::new();
    for p in providers {
        for part in p.parts().filter(|part| parent || !part.inline) {
            let s = source(sources, part.source)?;
            requests
                .entry(s.active.clone())
                .or_default()
                .push(part.physical.into());
        }
    }
    tx.files_for_plan(&requests, content).await
}

pub(super) fn material(
    b: &Provider<'_>,
    sources: &[Source],
    rows: &Rows,
    content: bool,
) -> Result<(String, String)> {
    let mut joined = String::new();
    let mut primary = String::new();
    let mut seen = HashSet::new();
    let mut bytes = 0;
    for part in b.parts().filter(|part| !part.inline) {
        let s = source(sources, part.source)?;
        let (payload, digest) = rows
            .get(&(s.active.clone(), part.physical.into()))
            .ok_or(MISSING)?;
        ensure(part.pin.is_empty() || part.pin == digest, CONFLICT)?;
        if primary.is_empty() {
            primary = digest.clone()
        }
        if !content {
            continue;
        }
        ensure(!payload.is_empty(), conflict("empty policy set"))?;
        if !b.merged() {
            return Ok((payload.clone(), primary));
        }
        bytes += payload.len();
        ensure(bytes <= 24 << 20, BAD)?;
        for line in payload.lines().filter(|s| !s.is_empty()) {
            if seen.insert(line) {
                joined.push_str(line);
                joined.push('\n');
            }
        }
    }
    Ok((joined, primary))
}

pub(super) async fn inputs(
    tx: &Tx,
    spec: &Spec,
    sources: &[Source],
) -> Result<publication::Inputs> {
    let providers = publication::providers(spec, sources)?;
    let summaries = tx
        .routing_summaries(sources.iter().map(|s| s.active.clone()).collect())
        .await?;
    let mut pending = vec![];
    for s in sources {
        let summary = summaries.get(&s.active).ok_or(MISSING)?;
        let registered = summary["referenceOnly"] == true;
        let revision = summary["commit"].as_str().unwrap_or_default();
        ensure(
            summary["origin"] == json!(s.origin)
                && (registered
                    || if s.origin.observed() {
                        shared::digest(revision)
                    } else {
                        domain::is_sha(revision)
                    }),
            CONFLICT,
        )?;
        if registered {
            pending.push(s.id)
        }
    }
    let content = pending.is_empty();
    let rows = read(tx, &providers, sources, content, true).await?;
    let mut addresses = BTreeMap::<String, Vec<String>>::new();
    let mut inputs = BTreeMap::new();
    let mut bytes = 0;
    for b in &providers {
        let s = source(sources, b.source)?;
        for part in b.parts() {
            let input = source(sources, part.source)?;
            if let Some((data, digest)) =
                rows.get(&(input.active.clone(), part.physical.to_owned()))
            {
                ensure(part.pin.is_empty() || part.pin == digest, CONFLICT)?;
                if part.inline && content {
                    let lines = addresses.entry(b.path.to_owned()).or_default();
                    ensure(!data.trim().is_empty(), BAD)?;
                    for line in data.lines() {
                        ensure(
                            lines.len() < 128
                                && line.starts_with("IP-CIDR")
                                && domain::canonical(line)? == line,
                            BAD,
                        )?;
                        if !lines.iter().any(|s| s == line) {
                            lines.push(line.to_owned())
                        }
                    }
                }
            } else {
                ensure(
                    summaries[&input.active]["selectedOnly"] == true
                        && rights::reason(&input.origin, part.physical).is_some(),
                    MISSING,
                )?;
                if !pending.contains(&input.id) {
                    pending.push(input.id)
                }
            }
        }
        if !pending.is_empty() {
            continue;
        }
        let (payload, _) = material(b, sources, &rows, content)?;
        bytes += payload.len();
        ensure(bytes <= 24 << 20, BAD)?;
        ensure(
            inputs
                .insert(
                    b.alias.to_owned(),
                    Input {
                        source: s.id,
                        commit: summaries[&s.active]["commit"]
                            .as_str()
                            .unwrap_or_default()
                            .into(),
                        name: s.name.clone(),
                        version: s.active.clone(),
                        payload,
                    },
                )
                .is_none(),
            BAD,
        )?;
    }
    Ok(publication::Inputs {
        rows: inputs,
        addresses,
        pending,
    })
}
