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
    groups: Option<&domain::proxy::Resolution>,
) -> Result<Document> {
    let request = draft(v, plan, a.name.clone())?;
    if plan.spec.module_exceptions.is_some() {
        ensure(request.kind == "rules" && request.path == "module", BAD)?;
        return render::ad_module(&plan.spec, "https://redacted.invalid/provider/ads");
    }
    if request.kind == "rules" {
        return render::independent(data, &plan.spec, &request.path);
    }
    ensure(
        plan.spec.proxy_groups.is_none() || request.subscription == plan.spec.group_subscription,
        conflict("subscription mismatch"),
    )?;
    let grant = selection(tx, a, &plan.group, request.subscription).await?;
    let nodes = grant
        .nodes
        .iter()
        .enumerate()
        .map(|(i, n)| {
            if groups.is_some() {
                json!({"id":n["id"],"name":n["name"],"group_ids":n["group_ids"],"address":"redacted.invalid","port":1})
            } else {
                json!({"id":i,"name":"redacted","group_ids":n["group_ids"],"address":"redacted.invalid","port":1})
            }
        })
        .collect::<Vec<_>>();
    let urls = (0..data.resources().len())
        .map(|i| format!("https://redacted.invalid/provider/set-{i}"))
        .collect::<Vec<_>>();
    render::merged(&plan.spec, data, &nodes, "REDACTED", &urls, groups)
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
    let plan = outlets::for_link(tx.routing_plan(link.plan, true).await?, link.subscription);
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
        let outcome =
            outlets::live(tx, a, &plan, &sources, prepare::status(&plan, &sources)?).await?;
        outcome.confirm(v)?;
        let health = outcome.health;
        if plan.spec.proxy_groups.is_some() {
            ensure(
                link.kind != "merged" || plan.spec.group_subscription == link.subscription,
                CONFLICT,
            )?;
            if a.name != owner.name {
                let nodes = outlets::pool(tx, &owner, &plan).await?;
                ensure(outlets::stamp(nodes.as_deref()) == outcome.binding, DENY)?;
            }
        }
        ensure(
            review::supports(&health, &link.path),
            conflict("format not supported for selected rules"),
        )?;
        if health["state"] == "limited" || plan.spec.proxy_groups.is_some() {
            ensure(
                v["review"] == review::for_link(&plan, &sources, &link, a)?,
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
    if links.is_empty() {
        return Ok(json!([]));
    }
    let ids = plans
        .iter()
        .flat_map(|p| p.spec.sources.iter().map(|s| s.id))
        .collect::<std::collections::BTreeSet<_>>();
    let sources = tx
        .selected_sources(ids.into_iter().collect())
        .await?
        .into_iter()
        .map(|s| (s.id, s))
        .collect();
    let owners = links
        .iter()
        .map(|l| l.owner.clone())
        .collect::<std::collections::BTreeSet<_>>()
        .into_iter()
        .collect::<Vec<_>>();
    let actors = tx
        .actors(&owners)
        .await?
        .into_iter()
        .map(|a| (a.name.clone(), a))
        .collect::<std::collections::BTreeMap<_, _>>();
    let roster = billing::Roster::load(
        tx,
        plans
            .iter()
            .filter_map(|p| p.spec.group_subscription)
            .chain(links.iter().filter_map(|l| l.subscription)),
    )
    .await?;
    let mut eligibility = std::collections::BTreeMap::new();
    let mut health_by_plan = std::collections::BTreeMap::new();
    let plans = plans
        .into_iter()
        .map(|p| (p.id, p))
        .collect::<std::collections::BTreeMap<_, _>>();
    let mut out = vec![];
    for l in links {
        let p = plans.get(&l.plan).ok_or(MISSING)?;
        a.group(&p.group)?;
        if let std::collections::btree_map::Entry::Vacant(entry) = health_by_plan.entry(p.id) {
            let health = if let Ok(s) = plans::resolve(&sources, a, p) {
                outlets::current(&roster, a, p, &s, prepare::status(p, &s)?)?.health
            } else {
                review::blocked(p)
            };
            entry.insert(health);
        }
        let health = &health_by_plan[&p.id];
        let status = if !l.enabled || !p.enabled {
            "disabled"
        } else if l.expires > 0 && l.expires <= now() {
            "expired"
        } else if health["access"] == "denied" {
            "restricted"
        } else if let Some(owner) = actors.get(&l.owner) {
            if !owner.scope.is_empty() || !owner.can("routing") || owner.group(&p.group).is_err() {
                "revoked"
            } else if (p.spec.proxy_groups.is_some() || l.kind == "merged") && {
                let id = if p.spec.proxy_groups.is_some() && !outlets::selectable(p) {
                    p.spec.group_subscription
                } else {
                    l.subscription
                };
                l.kind == "merged" && l.subscription != id
                    || !*eligibility
                        .entry((&owner.name, &p.group, id))
                        .or_insert_with(|| roster.one(owner, &p.group, id).is_ok())
            } {
                "unavailable"
            } else if plans::resolve(&sources, owner, p).is_ok()
                && review::supports(health, &l.path)
            {
                "active"
            } else {
                "conflict"
            }
        } else {
            "revoked"
        };
        let subscription = l.subscription.filter(|id| {
            a.can("subscriptions")
                && (p.spec.proxy_groups.is_none()
                    || (outlets::selectable(p) && roster.one(a, &p.group, Some(*id)).is_ok())
                    || (Some(*id) == p.spec.group_subscription && health["authorized"] == true))
        });
        out.push(json!({"id":l.id,"plan":l.plan,"revision":l.revision,"name":l.name,"group":p.group,"client":p.spec.client,"kind":l.kind,"subscription":subscription,"format":l.path,"enabled":l.enabled,"expires":l.expires,"state":status,"health":health,"canEdit":a.can("routing")&&(a.unrestricted()||a.name==l.owner)}));
    }
    Ok(V::Array(out))
}
