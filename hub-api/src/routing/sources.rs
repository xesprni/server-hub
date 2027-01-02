mod bindings;
use super::*;
use domain::{Origin, Source, label};
pub(super) fn manage_group(a: &Actor, group: &str) -> Result<()> {
    if group == "*" {
        a.require("admin")
    } else {
        a.require("routing-sources")?;
        a.group(group)
    }
}
fn hours(v: &V) -> Result<i32> {
    let h = num(v, "intervalHours")?;
    ensure(matches!(h, 0 | 6 | 12 | 24), BAD)?;
    Ok(h as i32)
}
pub(super) async fn get(tx: &Tx, a: &Actor, v: &V) -> Result<Source> {
    let s = tx.source(num(v, "source_id")?, false).await?;
    ensure(s.visible(a) && !s.draft, DENY)?;
    Ok(s)
}
async fn present(tx: &Tx, a: &Actor, s: &Source) -> Result<V> {
    let info = tx.routing_summary(&s.active).await?;
    Ok(describe(
        a,
        s,
        info,
        observations::deadline(tx, &s.origin).await?,
    ))
}
fn describe(a: &Actor, s: &Source, mut info: V, shared_retry: i64) -> V {
    if !s.active.is_empty() {
        rights::annotate(&s.origin, &mut info);
    }
    let time = now();
    let retry = s.retry_at(time);
    let sync_retry = retry.max(shared_retry);
    let allowed = rights::can_fetch(&s.origin, false);
    let state = match s.status(time) {
        "ready" if info["referenceOnly"] == true => "registered",
        status => status,
    };
    json!({"id":s.id,"name":s.name,"group":s.group,"revision":s.revision,"origin":s.origin,
 "system":shared::routing::registry::SOURCES.iter().any(|r|r[1]==s.origin.repo&&r[2]==s.origin.reference&&r[3]==s.origin.path&&r[4]==s.origin.adapter),
 "canEnable":s.writable(a) && rights::can_enable(s,info["referenceOnly"]==true),
 "canSync":s.writable(a) && s.enabled && s.running==0 && sync_retry==0 && allowed,
 "syncRetryAt":if allowed {sync_retry}else{retry},"canSchedule":rights::can_fetch(&s.origin,true),
 "enabled":s.enabled,"intervalHours":s.hours,"canEdit":s.writable(a),"state":state,"version":s.active,
 "checkedAt":s.checked,"syncedAt":s.synced,"error":s.current_error(time),"retryAt":retry,"summary":info})
}
pub(super) async fn list(tx: &Tx, a: &Actor) -> Result<V> {
    let mut items = vec![];
    let visible = tx.sources(Some(a)).await?;
    let versions = tx
        .routing_summaries(visible.iter().map(|s| s.active.clone()).collect())
        .await?;
    let cooldown = if visible.iter().any(|s| s.origin.observed()) {
        tx.observation_deadline().await?
    } else {
        0
    };
    for s in &visible {
        let info = if s.active.is_empty() {
            json!({})
        } else {
            versions.get(&s.active).ok_or(MISSING)?.clone()
        };
        items.push(describe(
            a,
            s,
            info,
            if s.origin.observed() {
                cooldown
            } else {
                integration::rate::github_deadline()
            },
        ));
    }
    bindings::availability(tx, &visible, &mut items).await?;
    let pending = if items.is_empty() && a.can("routing-sources") {
        tx.last_validation(a)
            .await?
            .map(|s| json!({"state":s.status(now()),"error":s.current_error(now())}))
    } else {
        None
    };
    Ok(
        json!({"items":items,"serverTime":now(),"pending":pending,"admin":a.unrestricted(),"manage":a.can("routing-sources"),"write":a.can("routing"),"merged":a.can("subscriptions")&&a.can("routing"),"groups":a.groups}),
    )
}
async fn impact(tx: &Tx, a: &Actor, s: &Source) -> Result<V> {
    let mut value = tx.source_impact(s.id, a).await?;
    // Count only links currently deliverable to the issuing account. Other
    // groups have already been reduced to the single restricted flag.
    if value["links"].as_array().is_some_and(|v| !v.is_empty()) {
        let ids = value["links"]
            .as_array()
            .ok_or(DOWN)?
            .iter()
            .filter_map(|l| l["plan"].as_i64())
            .collect::<Vec<_>>();
        let live = service::related(tx, a, &ids).await?;
        for item in value["plans"].as_array_mut().ok_or(DOWN)? {
            let count = live
                .as_array()
                .ok_or(DOWN)?
                .iter()
                .filter(|l| l["plan"] == item["id"] && l["state"] == "active")
                .count();
            item["activeLinks"] = json!(count);
        }
    } else {
        for item in value["plans"].as_array_mut().ok_or(DOWN)? {
            item["activeLinks"] = json!(0);
        }
    }
    value["proof"] = json!(hash(
        json!([s.id, s.revision, s.active, &value]).to_string()
    ));
    Ok(value)
}
pub(super) async fn validate(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    let group = string(v, "group")?;
    ensure(group == "*" || id(group), BAD)?;
    manage_group(a, group)?;
    let mut s = Source {
        snapshot_date: String::new(),
        snapshot_commit: String::new(),
        id: 0,
        actor: a.name.clone(),
        group: group.into(),
        name: label(string(v, "name")?)?,
        origin: Origin::parse(&v["origin"])?,
        revision: 1,
        enabled: true,
        draft: true,
        deleted: false,
        checked: 0,
        synced: 0,
        running: 0,
        hours: hours(v)?,
        error: String::new(),
        started: now(),
        active: String::new(),
    };
    ensure(
        rights::can_fetch(&s.origin, s.hours > 0),
        conflict("source review required"),
    )?;
    s.id = tx.save_source(&s).await?;
    sync::claim(tx, &mut s, &a.name).await
}
async fn candidate(tx: &Tx, a: &Actor, v: &V) -> Result<Source> {
    let s = tx.source(num(v, "validation")?, true).await?;
    ensure(s.draft && s.actor == a.name && s.writable(a), DENY)?;
    ensure(
        s.running == 0 && !s.active.is_empty() && s.error.is_empty() && s.synced + 1800 > now(),
        CONFLICT,
    )?;
    Ok(s)
}
pub(super) async fn write(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    if op == "sourceImpact" {
        let s = get(tx, a, v).await?;
        ensure(s.writable(a), DENY)?;
        if let Some(revision) = v.get("revision") {
            let prior = revision.as_i64().ok_or(BAD)?;
            ensure(
                s.running == 0
                    && (prior == s.revision
                        || (prior == s.revision - 1
                            && tx.last_sync_base(s.id).await? == Some(prior))),
                CONFLICT,
            )?;
        }
        let mut result = impact(tx, a, &s).await?;
        result["revision"] = json!(s.revision);
        return Ok(result);
    }
    tx.serialize("routing:mutations").await?;
    if op == "sourceValidate" {
        return validate(tx, a, v).await;
    }
    if op == "sourceCreate" {
        let mut s = candidate(tx, a, v).await?;
        s.draft = false;
        tx.save_source(&s).await?;
        return present(tx, a, &s).await;
    }
    let mut s = tx.source(num(v, "source_id")?, true).await?;
    ensure(!s.draft && s.writable(a), DENY)?;
    if op == "sourceSync" {
        ensure(s.enabled, CONFLICT)?;
        return sync::claim(tx, &mut s, &a.name).await;
    }
    let affected = impact(tx, a, &s).await?;
    ensure(
        s.running == 0
            && v["revision"] == s.revision
            && v["proof"] == affected["proof"]
            && v["confirmed"] == true,
        CONFLICT,
    )?;
    let referenced = affected["restricted"] == true
        || affected["plans"].as_array().is_some_and(|p| !p.is_empty());
    let prior = s.active.clone();
    match op {
        "sourceDelete" => {
            ensure(!referenced, conflict("source in use"))?;
            ensure(v["repo"] == s.origin.repo, BAD)?;
            s.deleted = true;
            s.enabled = false;
        }
        "sourceEdit" => {
            if v.get("validation").is_some() {
                let mut pending = candidate(tx, a, v).await?;
                ensure(
                    !referenced || pending.group == s.group,
                    conflict("source in use"),
                )?;
                pending.deleted = true;
                tx.save_source(&pending).await?;
                s.origin = pending.origin;
                s.name = pending.name;
                s.group = pending.group;
                s.active = pending.active;
                s.synced = pending.synced;
                s.checked = pending.checked;
                s.error.clear();
                s.hours = pending.hours;
            } else if v.get("name").is_some() {
                s.name = label(string(v, "name")?)?;
            } else if v.get("intervalHours").is_some() {
                s.hours = hours(v)?;
                ensure(
                    s.hours == 0 || rights::can_fetch(&s.origin, true),
                    conflict("source review required"),
                )?;
            } else {
                s.enabled = v["enabled"].as_bool().ok_or(BAD)?;
                ensure(
                    !s.enabled
                        || rights::can_enable(
                            &s,
                            tx.routing_summary(&s.active).await?["referenceOnly"] == true,
                        ),
                    conflict("source review required"),
                )?;
            }
        }
        "sourceRollback" => {
            let version = string(v, "version")?;
            ensure(version != s.active && !version.is_empty(), BAD)?;
            tx.has_version(s.id, version).await?;
            let info = tx.routing_summary(version).await?;
            ensure(
                info["referenceOnly"] != true && s.origin.compatible(&info["origin"]),
                CONFLICT,
            )?;
            s.origin = Origin::parse(&info["origin"])?;
            s.active = version.to_owned();
            s.hours = 0;
            s.error.clear();
        }
        _ => return Err(MISSING),
    }
    if s.active != prior {
        activation::stored(tx, s.id, &s.origin, &s.active).await?;
        let run = tx.routing_start(s.id, &a.name, &prior).await?;
        let details = sync::stats(&sync::diff(tx, &prior, &s.active).await?);
        tx.routing_finish(
            run,
            if op == "sourceRollback" {
                "rollback"
            } else {
                "edit"
            },
            &s.active,
            details,
        )
        .await?;
    }
    s.revision += 1;
    tx.save_source(&s).await?;
    Ok(json!({"id":s.id,"revision":s.revision}))
}
pub(super) async fn read(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    if op == "sources" {
        return list(tx, a).await;
    }
    if op == "sourceValidation" {
        let s = tx.source(num(v, "validation_id")?, false).await?;
        ensure(s.draft && s.actor == a.name && s.writable(a), DENY)?;
        return present(tx, a, &s).await;
    }
    let s = get(tx, a, v).await?;
    let key = &s.active;
    match op {
        "sourceHistory" => {
            let mut history = tx.routing_history(s.id, before(v)).await?;
            let summaries = tx
                .routing_summaries(
                    history
                        .as_array()
                        .ok_or(DOWN)?
                        .iter()
                        .filter_map(|r| r["sha"].as_str().map(str::to_owned))
                        .collect(),
                )
                .await?;
            for r in history.as_array_mut().ok_or(DOWN)? {
                let version = r["sha"].as_str().unwrap_or_default().to_owned();
                let info = summaries.get(&version).unwrap_or(&V::Null);
                r["version"] = json!(version);
                r["sha"] = info["commit"].clone();
                r["rollback"] = json!(
                    version != *key
                        && info["referenceOnly"] != true
                        && s.origin.compatible(&info["origin"])
                );
            }
            Ok(history)
        }
        "sourceDiff" => {
            let old = v["prior"].as_str().unwrap_or(key);
            let new = string(v, "version")?;
            if !old.is_empty() {
                tx.has_version(s.id, old).await?;
            }
            tx.has_version(s.id, new).await?;
            sync::diff(tx, old, new).await
        }
        "routingCatalog" | "routingFiles" => {
            ensure(v.get("version").is_none_or(|x| x == key), CONFLICT)?;
            if op == "routingCatalog" {
                tx.routing_catalog(key, v, bindings::filter(&s, v)?).await
            } else {
                tx.inspect_file(key, string(v, "path")?, after_id(v)? as usize)
                    .await
            }
        }
        _ => Err(MISSING),
    }
}
