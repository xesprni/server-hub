//! The child capability signs one immutable segment; it cannot be replayed as the parent link.
use super::*;
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use domain::{Link, combine::Compiled, render};
use hmac::{Hmac, Mac};
use service::Document;
use sha2::Sha256;

pub(super) fn configured() -> bool {
    std::env::var("ROUTING_SIGNING_KEY").is_ok_and(|s| shared::digest(&s))
}
fn signer(domain: &str, payload: &str) -> Result<Hmac<Sha256>> {
    let key = std::env::var("ROUTING_SIGNING_KEY").map_err(|_| conflict("missing signing key"))?;
    ensure(shared::digest(&key), conflict("missing signing key"))?;
    let mut mac = Hmac::<Sha256>::new_from_slice(key.as_bytes()).map_err(|_| DOWN)?;
    mac.update(domain.as_bytes());
    mac.update(&[0]);
    mac.update(payload.as_bytes());
    Ok(mac)
}
pub(super) fn seal(domain: &str, payload: &str) -> Result<String> {
    Ok(format!(
        "{:x}",
        signer(domain, payload)?.finalize().into_bytes()
    ))
}
fn signature(link: &Link, resource: &str) -> Result<Hmac<Sha256>> {
    signer(
        "provider",
        &json!([link.digest, link.id, link.revision, resource]).to_string(),
    )
}
fn resource(data: &Compiled, revision: i64, index: usize, context: &str) -> Result<String> {
    let g = data.resources().get(index).ok_or(MISSING)?;
    let digest = hash(json!([revision, g.source, g.path, g.target, g.lines]).to_string());
    let digest = if context.is_empty() {
        digest
    } else {
        hash(format!("{digest}/{context}"))
    };
    Ok(format!("{index}-{digest}"))
}
impl Hub {
    pub(super) async fn routing_download(&self, digest: &str) -> Result<Document> {
        let tx = self.store.snapshot().await?;
        let link = tx.lookup_link(digest).await?;
        self.authenticated(digest)?;
        resolve(self, tx, link, None).await
    }
    pub(super) async fn routing_provider(
        &self,
        id: i64,
        key: &str,
        proof: &str,
    ) -> Result<Document> {
        ensure(key.len() <= 72 && proof.len() <= 64, MISSING)?;
        let tx = self.store.snapshot().await?;
        let link = tx.read_link(id).await?;
        ensure(link.kind == "merged", MISSING)?;
        let bytes = URL_SAFE_NO_PAD.decode(proof).map_err(|_| MISSING)?;
        signature(&link, key)?
            .verify_slice(&bytes)
            .map_err(|_| MISSING)?;
        self.authenticated(&link.digest)?;
        resolve(self, tx, link, Some(key)).await
    }
}
async fn authorize(
    tx: &Tx,
    link: &Link,
) -> Result<(
    domain::Plan,
    Vec<domain::Source>,
    Option<crate::billing::Selection>,
)> {
    ensure(link.expires == 0 || link.expires > now(), MISSING)?;
    let plan = tx.routing_plan(link.plan, false).await?;
    let owner = if link.owner.starts_with("svc-")
        && link.owner[4..].parse::<uuid::Uuid>().is_ok()
        && tx.managed_link(link.id).await?
    {
        // A fulfillment binding can only read its original immutable plan
        // revision, within its single group, without operator privileges.
        ensure(
            link.kind == "merged"
                && link.subscription.is_some()
                && plan.spec.proxy_groups.is_none()
                && plan.spec.group_subscription.is_none()
                && tx
                    .check_binding(
                        link.id,
                        link.subscription.ok_or(MISSING)?,
                        &plan.group,
                        plan.revision,
                    )
                    .await?,
            MISSING,
        )?;
        Actor {
            name: link.owner.clone(),
            role: "!fulfillment".into(),
            perms: vec!["routing".into(), "subscriptions".into()],
            groups: vec![plan.group.clone()],
            menus: vec![],
            scope: String::new(),
        }
    } else {
        tx.actor(&link.owner).await?
    };
    ensure(
        plan.enabled && owner.scope.is_empty() && owner.can("routing"),
        DENY,
    )?;
    let sources = plans::resolve_sources(tx, &owner, &plan).await?;
    let custom = plan.spec.proxy_groups.is_some();
    if custom && link.kind == "merged" {
        ensure(link.subscription == plan.spec.group_subscription, MISSING)?;
    }
    let grant = if link.kind == "merged" || custom {
        Some(
            service::selection(
                tx,
                &owner,
                &plan.group,
                if custom {
                    plan.spec.group_subscription
                } else {
                    link.subscription
                },
            )
            .await?,
        )
    } else {
        None
    };
    Ok((plan, sources, grant))
}
async fn resolve(hub: &Hub, tx: Tx, link: Link, child: Option<&str>) -> Result<Document> {
    let (plan, sources, initial) = authorize(&tx, &link).await?;
    tx.commit().await?;
    let data = plans::compile(hub, &plan, &sources, "").await?;
    let graph = if plan.spec.proxy_groups.is_some() {
        let nodes = initial.as_ref().map(|g| g.nodes.as_slice());
        Some((
            outlets::stamp(nodes),
            std::sync::Arc::new(domain::proxy::resolve(&plan.spec, nodes)?),
        ))
    } else {
        None
    };
    let outcome = outlets::evaluate(&plan, &sources, data.report["health"].clone(), graph)?;
    let check = hub.store.snapshot().await?;
    let fresh = check.read_link(link.id).await?;
    ensure(
        fresh.revision == link.revision && fresh.digest == link.digest,
        MISSING,
    )?;
    let (current, versions, grant) = authorize(&check, &fresh).await?;
    ensure(
        review::key(&plan, &sources) == review::key(&current, &versions),
        MISSING,
    )?;
    check.commit().await?;
    ensure(review::supports(&outcome.health, &link.path), MISSING)?;
    let mut context = String::new();
    if outcome.resolved.is_some() {
        ensure(
            outcome.binding == outlets::stamp(grant.as_ref().map(|g| g.nodes.as_slice())),
            MISSING,
        )?;
        context = outcome.proof.clone().ok_or(MISSING)?;
    }
    if link.kind == "rules" {
        return render::independent(&data, &plan.spec, &link.path);
    }
    let grant = grant.ok_or(MISSING)?;
    if let Some(key) = child {
        let i = key
            .split_once('-')
            .ok_or(MISSING)?
            .0
            .parse::<usize>()
            .map_err(|_| MISSING)?;
        ensure(resource(&data, plan.revision, i, &context)? == key, MISSING)?;
        return Ok(render::provider(
            &data.resources()[i],
            plan.spec.client == "mihomo",
        ));
    }
    let origin = service::origin()?;
    let urls = (0..data.resources().len())
        .map(|i| {
            let key = resource(&data, plan.revision, i, &context)?;
            let proof = URL_SAFE_NO_PAD.encode(signature(&link, &key)?.finalize().into_bytes());
            Ok(format!(
                "{origin}/routing/providers/{}/{key}/{proof}",
                link.id
            ))
        })
        .collect::<Result<Vec<_>>>()?;
    render::merged(
        &plan.spec,
        &data,
        &grant.nodes,
        &grant.credential,
        &urls,
        outcome.resolved.as_deref(),
    )
}
