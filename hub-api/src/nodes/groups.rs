use super::*;
use std::collections::{BTreeMap, BTreeSet};

pub(super) fn region(v: &V, name: &str, changed: bool) -> Result<Option<String>> {
    if let Some(raw) = v.get("region_code") {
        let r = raw.as_str().ok_or(BAD)?;
        ensure(
            r == "Other" || r.len() == 2 && r.bytes().all(|b| b.is_ascii_uppercase()),
            BAD,
        )?;
        return Ok(Some(r.into()));
    }
    if !changed {
        return Ok(None);
    }
    let name = name.to_ascii_lowercase();
    let labels = [
        ("HK", "hongkong"),
        ("TW", "taipei"),
        ("JP", "tokyo"),
        ("SG", "singapore"),
        ("KR", "seoul"),
        ("US", "seattle"),
        ("DE", "frankfurt"),
        ("GB", "london"),
        ("FR", "paris"),
        ("NL", "amsterdam"),
        ("CA", "toronto"),
        ("AU", "sydney"),
    ];
    Ok(Some(
        labels
            .into_iter()
            .find(|(r, city)| {
                name.contains(city)
                    || name
                        .split(|c: char| !c.is_ascii_alphabetic())
                        .any(|p| r.eq_ignore_ascii_case(p))
            })
            .map_or("Other", |(r, _)| r)
            .into(),
    ))
}
pub(super) async fn decorate(tx: &Tx, a: &Actor, mut rows: V) -> Result<V> {
    let nodes = rows.as_array_mut().ok_or(DOWN)?;
    let ids = nodes
        .iter()
        .map(|n| num(n, "id"))
        .collect::<Result<Vec<_>>>()?;
    let tags = tx.tags(ids, a.unrestricted()).await?;
    for (row, t) in nodes.iter_mut().zip(tags) {
        ensure(row["id"] == t["id"], CONFLICT)?;
        row["groups"] = t["groups"].clone();
        row["online_status"] = json!(if row["online"] != true {
            "offline"
        } else if row["ready"] != true || row["kernel_running"] == false {
            "syncing"
        } else {
            "online"
        });
    }
    Ok(rows)
}
pub(super) async fn membership(tx: &Tx, a: &Actor, node: i64, v: &V) -> Result<()> {
    if !v.is_object() || v.get("add_group_ids").is_none() && v.get("remove_group_ids").is_none() {
        return Ok(());
    }
    a.require("admin")?;
    let add = ids(v, "add_group_ids")?;
    let remove = ids(v, "remove_group_ids")?;
    ensure(
        add.len() + remove.len() <= 100 && add.iter().all(|i| !remove.contains(i)),
        BAD,
    )?;
    tx.set_membership(node, add, remove).await
}
fn ids(v: &V, k: &str) -> Result<Vec<i64>> {
    let list: Vec<i64> =
        serde_json::from_value(v.get(k).cloned().unwrap_or(json!([]))).map_err(|_| BAD)?;
    ensure(
        list.len() <= 5000
            && list.iter().all(|x| *x > 0)
            && list.iter().collect::<BTreeSet<_>>().len() == list.len(),
        BAD,
    )?;
    Ok(list)
}
async fn read(tx: &Tx, id: Option<i64>) -> Result<V> {
    let mut out = tx
        .directory(id, now() - setting("NODE_OFFLINE_SECONDS", 180))
        .await?;
    let mut refs = tx
        .group_references(id)
        .await?
        .into_iter()
        .map(|v| Ok((num(&v, "id")?, v)))
        .collect::<Result<BTreeMap<_, _>>>()?;
    let list = out["items"].as_array_mut().ok_or(DOWN)?;
    for item in list.iter_mut() {
        let mut r = refs.remove(&num(item, "id")?).ok_or(CONFLICT)?;
        r.as_object_mut().ok_or(DOWN)?.remove("id");
        for (key, rows) in r.as_object().ok_or(DOWN)? {
            item["ref_counts"][key] = json!(rows.as_array().ok_or(DOWN)?.len());
        }
        item["references"] = r;
    }
    if id.is_some() {
        list.pop().ok_or(MISSING)
    } else {
        Ok(out)
    }
}
pub(super) async fn handle(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    // These groups may cross both host and commerce boundaries.
    a.require("admin")?;
    ensure(
        a.menus.is_empty() || a.menus.iter().any(|m| m == "nodes"),
        DENY,
    )?;
    if op == "groupList" {
        return read(tx, None).await;
    }
    let id = if op == "groupCreate" {
        None
    } else {
        Some(num(v, "node_group_id")?)
    };
    if op == "groupDetail" {
        return read(tx, id).await;
    }
    tx.serialize("routing:mutations").await?;
    let mut data = if let Some(id) = id {
        let current = read(tx, Some(id)).await?;
        ensure(
            !v.get("revision")
                .is_some_and(|rev| rev != &current["revision"]),
            CONFLICT,
        )?;
        if op == "groupDelete" {
            return remove(tx, a, id, v, &current).await;
        }
        if op == "groupBatch" {
            let add = ids(v, "add_node_ids")?;
            let drop = ids(v, "remove_node_ids")?;
            ensure(!add.is_empty() || !drop.is_empty(), BAD)?;
            ensure(
                !add.iter().any(|x| drop.contains(x))
                    && tx.known_nodes(&add).await?
                    && tx.known_nodes(&drop).await?,
                BAD,
            )?;
            tx.write_members(id, false, add, drop, current["match_mode"] != "explicit")
                .await?;
            return read(tx, Some(id)).await;
        }
        ensure(v.get("slug").is_none_or(|s| s == &current["slug"]), BAD)?;
        current
    } else {
        json!({"description":"","color":"#3b5bdb","match_mode":"explicit","rule_filter":{"regions":[],"keyword":""}})
    };
    data.as_object_mut()
        .ok_or(BAD)?
        .extend(v.as_object().ok_or(BAD)?.clone());
    key(&data, "slug")?;
    string(&data, "name")?;
    let color = string(&data, "color")?;
    ensure(
        color.len() == 7
            && color.starts_with('#')
            && color[1..].bytes().all(|c| c.is_ascii_hexdigit()),
        BAD,
    )?;
    ensure(
        data["description"]
            .as_str()
            .is_some_and(|s| s.len() <= 1000 && !s.contains(char::is_control)),
        BAD,
    )?;
    let mode = key(&data, "match_mode")?;
    ensure(matches!(mode, "explicit" | "rule" | "hybrid"), BAD)?;
    let filter = &data["rule_filter"];
    let regions = if filter.get("regions").is_some() {
        names(filter, "regions")?
    } else {
        vec![]
    };
    ensure(
        filter.is_object()
            && regions
                .iter()
                .all(|r| r == "Other" || r.len() == 2 && r.bytes().all(|c| c.is_ascii_uppercase()))
            && filter.get("keyword").is_none_or(V::is_string),
        BAD,
    )?;
    let kw = filter["keyword"].as_str().unwrap_or("");
    ensure(
        kw.len() <= 96
            && !kw.contains(char::is_control)
            && (mode == "explicit" || !regions.is_empty() || !kw.trim().is_empty()),
        BAD,
    )?;
    let members = if mode == "rule" {
        vec![]
    } else {
        ids(&data, "member_ids")?
    };
    let drop = if mode == "explicit" {
        vec![]
    } else {
        ids(&data, "excluded_node_ids")?
    };
    ensure(
        tx.known_nodes(&members).await?
            && tx.known_nodes(&drop).await?
            && !members.iter().any(|x| drop.contains(x)),
        BAD,
    )?;
    let id = tx.write_group(id, &data, regions).await?;
    tx.write_members(id, true, members, drop, mode != "explicit")
        .await?;
    read(tx, Some(id)).await
}
fn rebind(spec: &mut V, id: i64, to: Option<i64>) {
    if let Some(list) = spec["node_group_ids"].as_array_mut()
        && list.contains(&json!(id))
    {
        list.retain(|i| i != id);
        if let Some(target) = to
            && !list.contains(&json!(target))
        {
            list.push(json!(target))
        }
    }
    if let Some(groups) = spec["proxyGroups"].as_array_mut() {
        for g in groups {
            if let Some(ms) = g["members"].as_array_mut() {
                let mut seen = BTreeSet::new();
                ms.retain_mut(|m| {
                    if m["kind"] != "node_group" {
                        return true;
                    }
                    if m["group_id"] == id {
                        let Some(t) = to else { return false };
                        m["group_id"] = json!(t);
                    }
                    seen.insert(m["group_id"].as_i64())
                });
                if ms.is_empty() {
                    g["type"] = json!("select");
                    g["probe"] = json!({});
                    g["members"] = json!([{"kind":"builtin","value":"REJECT"}]);
                }
            }
        }
    }
}
async fn remove(tx: &Tx, a: &Actor, id: i64, v: &V, current: &V) -> Result<V> {
    let refs = &current["references"];
    let to = v
        .get("migrate_to_group_id")
        .map(|_| num(v, "migrate_to_group_id"))
        .transpose()?;
    let force = v["force_unbind"] == true;
    ensure(to != Some(id) && !(to.is_some() && force), BAD)?;
    if to.is_none()
        && !force
        && refs
            .as_object()
            .ok_or(DOWN)?
            .values()
            .any(|rows| rows != &json!([]))
    {
        return Ok(json!({"error":"group in use","references":refs}));
    }
    let target = if to.is_some() {
        read(tx, to).await?
    } else {
        V::Null
    };
    let plan_ids = refs["routing_plans"]
        .as_array()
        .ok_or(DOWN)?
        .iter()
        .map(|p| num(p, "id"))
        .collect::<Result<Vec<_>>>()?;
    for mut old in tx.rebind_plans(plan_ids).await? {
        let draft = old
            .as_object_mut()
            .ok_or(DOWN)?
            .remove("draft")
            .unwrap_or_default();
        let mut new = old.clone();
        if to.is_none() && new["spec"]["node_group_ids"] == json!([id]) {
            new["enabled"] = json!(false);
        }
        rebind(&mut new["spec"], id, to);
        new["draft"] = draft;
        if new["draft"].is_object() {
            if to.is_none() && new["draft"]["spec"]["node_group_ids"] == json!([id]) {
                new["draft"]["enabled"] = json!(false);
            }
            rebind(&mut new["draft"]["spec"], id, to);
        }
        tx.rebind_plan(num(&old, "id")?, &old, &new, &a.name)
            .await?;
    }
    tx.transfer_group(id, key(current, "slug")?, to, target["slug"].as_str())
        .await?;
    Ok(json!({"id":id,"deleted":true}))
}
