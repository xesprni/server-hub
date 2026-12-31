use super::*;
use crate::billing;
use domain::{Link, Plan, combine::Compiled, render};
pub(super) use render::Document;

pub(super) fn origin() -> Result<String> {
    let base = std::env::var("ROUTING_PUBLIC_ORIGIN")
        .and_then(|s| {
            if s.is_empty() {
                Err(std::env::VarError::NotPresent)
            } else {
                Ok(s)
            }
        })
        .map_err(|_| conflict("configure routing provider origin"))?;
    let parsed = reqwest::Url::parse(&base).map_err(|_| DOWN)?;
    ensure(
        parsed.origin().ascii_serialization() == base
            && (parsed.scheme() == "https"
                || parsed.scheme() == "http"
                    && matches!(parsed.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"))),
        DOWN,
    )?;
    Ok(base)
}
pub(super) async fn selection(
    tx: &Tx,
    a: &Actor,
    group: &str,
    subscription: Option<i64>,
) -> Result<billing::Selection> {
    let id = subscription.ok_or(BAD)?;
    billing::select(tx, a, group, Some(id))
        .await?
        .pop()
        .ok_or(conflict("no eligible nodes"))
}
fn draft(v: &V, plan: &Plan, owner: String) -> Result<Link> {
    let kind = key(v, "kind")?.to_owned();
    let subscription = if v["subscription"].is_null() {
        None
    } else {
        Some(num(v, "subscription")?)
    };
    let path = key(v, "format")?.to_owned();
    let expires = if v.get("expires").is_some() {
        num(v, "expires")?
    } else {
        0
    };
    ensure(expires == 0 || expires > now(), BAD)?;
    ensure(
        match kind.as_str() {
            "merged" => {
                subscription.is_some()
                    && path
                        == if plan.spec.client == "mihomo" {
                            "yaml"
                        } else {
                            "conf"
                        }
            }
            "rules" => {
                subscription.is_none()
                    && matches!(path.as_str(), "classical" | "domain" | "list" | "module")
            }
            _ => false,
        },
        BAD,
    )?;
    Ok(Link {
        id: 0,
        plan: plan.id,
        owner,
        kind,
        path,
        subscription,
        name: String::new(),
        enabled: true,
        expires,
        revision: 0,
        digest: String::new(),
    })
}
pub(super) async fn preview(
    tx: &Tx,
    a: &Actor,
    plan: &Plan,
    data: &Compiled,
    v: &V,
) -> Result<Document> {
    let request = draft(v, plan, a.name.clone())?;
    if request.kind == "rules" {
        return render::independent(data, &plan.spec, &request.path);
    }
    let grant = selection(tx, a, &plan.group, request.subscription).await?;
    let nodes = grant
        .nodes
        .iter()
        .enumerate()
        .map(|(i, _)| json!({"id":i,"name":"redacted","address":"redacted.invalid","port":1}))
        .collect::<Vec<_>>();
    let urls = (0..data.resources().len())
        .map(|i| format!("https://redacted.invalid/provider/set-{i}"))
        .collect::<Vec<_>>();
    render::merged(&plan.spec, data, &nodes, "REDACTED", &urls)
}
pub(super) async fn change(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    ensure(v["confirmed"] == true, BAD)?;
    let mut link = if op == "routingIssue" {
        let p = tx.routing_plan(num(v, "plan")?, false).await?;
        let mut item = draft(v, &p, a.name.clone())?;
        item.name = domain::label(string(v, "name")?)?;
        item
    } else {
        let link = tx.lock_link(num(v, "link_id")?).await?;
        ensure(link.owner == a.name || a.unrestricted(), DENY)?;
        ensure(v["revision"] == link.revision, CONFLICT)?;
        link
    };
    let plan = tx.routing_plan(link.plan, true).await?;
    a.group(&plan.group)?;
    let secret = if op == "routingToggle" {
        link.enabled = v["enabled"].as_bool().ok_or(BAD)?;
        None
    } else {
        Some(crate::config::token())
    };
    if link.enabled || secret.is_some() {
        ensure(link.expires == 0 || link.expires > now(), CONFLICT)?;
        ensure(plan.enabled && v["planRevision"] == plan.revision, CONFLICT)?;
        let owner = tx.actor(&link.owner).await?;
        ensure(owner.scope.is_empty() && owner.can("routing"), DENY)?;
        let sources = plans::resolve_sources(tx, &owner, &plan).await?;
        ensure(v["versions"] == plans::manifest(&sources), CONFLICT)?;
        let health = prepare::status(&plan, &sources)?;
        ensure(
            review::supports(&health, &link.path),
            conflict("format not supported for selected rules"),
        )?;
        if health["state"] == "limited" {
            ensure(
                v["review"]
                    == review::receipt(&plan, &sources, &link.kind, &link.path, link.subscription)?,
                CONFLICT,
            )?;
        }
        if link.kind == "merged" {
            origin()?;
            selection(tx, &owner, &plan.group, link.subscription).await?;
            if a.name != owner.name {
                selection(tx, a, &plan.group, link.subscription).await?;
            }
        }
    }
    let id = tx.save_link(link, secret.as_ref().map(hash)).await?;
    Ok(if let Some(k) = secret {
        json!({"id":id,"link":format!("/routing/download/{k}")})
    } else {
        json!({"id":id})
    })
}

pub(super) async fn list(tx: &Tx, a: &Actor) -> Result<V> {
    let links = tx.routing_links(a).await?;
    let ids = links.iter().map(|l| l.plan).collect::<Vec<_>>();
    present(tx, tx.referenced_plans(&ids).await?, links, a).await
}
pub(super) async fn related(tx: &Tx, a: &Actor, ids: &[i64]) -> Result<V> {
    present(
        tx,
        tx.referenced_plans(ids).await?,
        tx.related_links(ids).await?,
        a,
    )
    .await
}
async fn present(tx: &Tx, plans: Vec<Plan>, links: Vec<Link>, a: &Actor) -> Result<V> {
    let plans = plans
        .into_iter()
        .map(|p| (p.id, p))
        .collect::<std::collections::BTreeMap<_, _>>();
    let mut out = vec![];
    for l in links {
        let p = plans.get(&l.plan).ok_or(MISSING)?;
        a.group(&p.group)?;
        let health = if let Ok(s) = plans::resolve_sources(tx, a, p).await {
            prepare::status(p, &s)?
        } else {
            review::blocked(p)
        };
        let status = if !l.enabled || !p.enabled {
            "disabled"
        } else if l.expires > 0 && l.expires <= now() {
            "expired"
        } else if let Ok(owner) = tx.actor(&l.owner).await {
            if !owner.scope.is_empty() || !owner.can("routing") || owner.group(&p.group).is_err() {
                "revoked"
            } else if l.kind == "merged"
                && selection(tx, &owner, &p.group, l.subscription)
                    .await
                    .is_err()
            {
                "unavailable"
            } else if plans::resolve_sources(tx, &owner, p).await.is_ok()
                && review::supports(&health, &l.path)
            {
                "active"
            } else {
                "conflict"
            }
        } else {
            "revoked"
        };
        out.push(json!({"id":l.id,"plan":l.plan,"revision":l.revision,"name":l.name,"group":p.group,"client":p.spec.client,"kind":l.kind,"subscription":l.subscription.filter(|_|a.can("subscriptions")),"format":l.path,"enabled":l.enabled,"expires":l.expires,"state":status,"health":health,"canEdit":a.can("routing")&&(a.unrestricted()||a.name==l.owner)}));
    }
    Ok(V::Array(out))
}
