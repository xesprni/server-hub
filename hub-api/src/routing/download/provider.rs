//! Authorization and the signed resource key are checked independently of
//! sharing a public rule document between callers. No snapshot spans a wait.
use super::*;
use cache::Entry;
use domain::{
    Plan, Source,
    combine::Segment,
    publication::{self, Input},
};
use std::{
    sync::{Arc, LazyLock},
    time::Duration,
};
use tokio::sync::{OwnedSemaphorePermit, Semaphore};

static READS: LazyLock<Arc<Semaphore>> = LazyLock::new(|| Arc::new(Semaphore::new(16)));
static FILLS: LazyLock<Vec<tokio::sync::Mutex<()>>> =
    LazyLock::new(|| (0..256).map(|_| tokio::sync::Mutex::new(())).collect());
const BUSY: Error = Error(Failure::Busy, "provider capacity");
pub(super) async fn fill(address: &str) -> Result<tokio::sync::MutexGuard<'static, ()>> {
    let stripe = usize::from_str_radix(&address[..2], 16).map_err(|_| DOWN)?;
    tokio::time::timeout(Duration::from_secs(3), FILLS[stripe].lock())
        .await
        .map_err(|_| BUSY)
}
pub(super) async fn permit() -> Result<OwnedSemaphorePermit> {
    tokio::time::timeout(Duration::from_secs(3), READS.clone().acquire_owned())
        .await
        .map_err(|_| BUSY)?
        .map_err(|_| DOWN)
}
fn trace(event: &str) {
    if std::env::var("ROUTING_TRACE").as_deref() == Ok("1") {
        eprintln!("routing provider {event}")
    }
}

pub(super) fn remember(namespace: &str, key: &str, doc: Document) {
    cache::insert(
        format!("{namespace}:{key}"),
        Entry {
            doc: Arc::new(doc),
            digest: String::new(),
            pin: String::new(),
        },
    );
}

pub(super) struct Hit {
    pub doc: Arc<Document>,
    pub recheck: bool,
}

pub(super) fn context(p: &Plan, sources: &[Source], stamp: &str) -> Result<String> {
    let version = review::key(p, sources);
    if p.spec.proxy_groups.is_some() {
        seal("members", &format!("{stamp}/{version}"))
    } else {
        Ok(version)
    }
}
pub(super) fn legacy(namespace: &str, key: &str) -> Option<Arc<Document>> {
    let entry = cache::reuse(&format!("{namespace}:{key}"))?;
    trace("reuse");
    Some(entry.doc)
}
pub(super) async fn get(
    hub: &Hub,
    p: &Plan,
    sources: &[Source],
    stamp: &str,
    key: &str,
) -> Result<Option<Hit>> {
    ensure(rights::restrictions(p, sources).is_empty(), MISSING)?;
    let context = context(p, sources, stamp)?;
    let spec = &p.spec;
    if spec.distribution.is_none() && spec.module_exceptions.is_none() {
        return Ok(legacy(&context, key).map(|doc| Hit { doc, recheck: true }));
    }
    let index = key
        .split_once('-')
        .ok_or(MISSING)?
        .0
        .parse::<usize>()
        .map_err(|_| MISSING)?;
    let bindings = publication::providers(spec, sources)?;
    let b = bindings.get(index).ok_or(MISSING)?;
    let s = crate::routing::publication::source(sources, b.source)?;
    let inputs = b
        .parts()
        .filter(|part| !part.inline)
        .map(|part| {
            let s = crate::routing::publication::source(sources, part.source)?;
            Ok(json!([s.active, s.origin, part.physical, part.pin]))
        })
        .collect::<Result<Vec<_>>>()?;
    let terminal = spec
        .distribution
        .as_ref()
        .is_some_and(|d| d.terminal_set == b.path);
    // Same immutable input and all content-affecting transformations. A hit
    // never substitutes for matching the requesting link's signed digest.
    let address = hash(
        json!([
            inputs,
            b.dns,
            spec.client,
            b.no_resolve,
            terminal,
            spec.profile().omit.get(b.physical)
        ])
        .to_string(),
    );
    let verify = |entry: Entry, recheck| -> Result<Option<Hit>> {
        ensure(b.pin.is_empty() || b.pin == entry.pin, MISSING)?;
        ensure(
            signed_key(
                p.revision,
                b.source,
                b.path,
                b.target,
                &entry.digest,
                index,
                &context,
            ) == key,
            MISSING,
        )?;
        Ok(Some(Hit {
            doc: entry.doc,
            recheck,
        }))
    };
    if let Some(entry) = cache::reuse(&address) {
        trace("reuse");
        return verify(entry, false);
    }
    let _lock = fill(&address).await?;
    if let Some(entry) = cache::reuse(&address) {
        trace("coalesced");
        return verify(entry, true);
    }
    let tx = hub.store.snapshot().await?;
    let rows =
        crate::routing::publication::read(&tx, std::slice::from_ref(b), sources, true, false)
            .await?;
    tx.commit().await?;
    let (payload, pin) = crate::routing::publication::material(b, sources, &rows, true)?;
    let attribution = notices::inputs(sources, b);
    trace("single");
    let spec = spec.clone();
    let source = s.clone();
    let path = b.path.to_owned();
    let target = b.target.to_owned();
    let dns = b.dns;
    let no_resolve = b.no_resolve;
    let entry = tokio::task::spawn_blocking(move || -> Result<Entry> {
        let input = Input {
            source: source.id,
            commit: String::new(),
            name: String::new(),
            version: source.active.clone(),
            payload,
        };
        let lines = input.lines(&spec, &path, dns, &mut 0)?;
        let digest = hash(lines.join("\n"));
        let g = Segment {
            source: source.id,
            path,
            target,
            resolve: publication::resolve_ips(no_resolve, &lines),
            lines,
        };
        let doc = attribution.attach(render::provider(&g, spec.client == "mihomo"));
        Ok(Entry {
            doc: Arc::new(doc),
            digest,
            pin,
        })
    })
    .await
    .map_err(|_| DOWN)??;
    let hit = verify(entry.clone(), true)?;
    cache::insert(address, entry);
    Ok(hit)
}
