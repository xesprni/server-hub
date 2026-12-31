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
    Ok(
        json!({"id":s.id,"name":s.name,"group":s.group,"revision":s.revision,"origin":s.origin,
 "enabled":s.enabled,"intervalHours":s.hours,"canEdit":s.writable(a),"state":s.status(),"version":s.active,
 "checkedAt":s.checked,"syncedAt":s.synced,"error":s.error,"summary":info}),
    )
}
pub(super) async fn list(tx: &Tx, a: &Actor) -> Result<V> {
    let mut items = vec![];
    for s in tx.sources(Some(a)).await? {
        items.push(present(tx, a, &s).await?);
    }
    let pending = if items.is_empty() && a.can("routing-sources") {
        tx.last_validation(a)
            .await?
            .map(|s| json!({"state":s.status(),"error":s.error}))
    } else {
        None
    };
    Ok(
        json!({"items":items,"pending":pending,"admin":a.unrestricted(),"manage":a.can("routing-sources"),"write":a.can("routing"),"merged":a.can("subscriptions")&&a.can("routing"),"groups":a.groups}),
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
        return impact(tx, a, &s).await;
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
            } else if v.get("intervalHours").is_some() {
                s.hours = hours(v)?;
            } else {
                s.enabled = v["enabled"].as_bool().ok_or(BAD)?;
            }
        }
        "sourceRollback" => {
            let version = string(v, "version")?;
            ensure(version != s.active && !version.is_empty(), BAD)?;
            tx.has_version(s.id, version).await?;
            let info = tx.routing_summary(version).await?;
            ensure(s.origin.compatible(&info["origin"]), CONFLICT)?;
            s.origin = Origin::parse(&info["origin"])?;
            s.active = version.to_owned();
            s.hours = 0;
            s.error.clear();
        }
        _ => return Err(MISSING),
    }
    if s.active != prior {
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
            for r in history.as_array_mut().ok_or(DOWN)? {
                let version = r["sha"].as_str().unwrap_or_default().to_owned();
                let info = tx.routing_summary(&version).await?;
                r["version"] = json!(version);
                r["sha"] = info["commit"].clone();
                r["rollback"] = json!(version != *key && s.origin.compatible(&info["origin"]));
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
                tx.routing_catalog(key, v).await
            } else {
                tx.inspect_file(key, string(v, "path")?, after_id(v)? as usize)
                    .await
            }
        }
        _ => Err(MISSING),
    }
}
