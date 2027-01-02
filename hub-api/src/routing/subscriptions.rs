use super::*;
use crate::billing;
pub(super) struct Desk;
impl Action for Desk {
    fn issued(op: &str) -> Option<&'static str> {
        (op == "deskDelivery").then_some("link")
    }
    async fn execute(hub: &Hub, cmd: Command<'_>) -> Result<V> {
        let probe = matches!(cmd.operation, "deskTest" | "deskPreview");
        let result = hub.execute::<Self>(Command { ..cmd }).await?;
        if probe {
            return delivery::probe(hub, cmd.operation, cmd.body, result).await;
        }
        Ok(result)
    }
    async fn run(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
        a.require("subscriptions")?;
        // Rich inventory includes cross-business membership, private customer links
        // and delivery capabilities. A scoped actor keeps the legacy scoped tools.
        a.require("admin")?;
        ensure(
            a.menus.is_empty() || a.menus.iter().any(|m| m == "subscriptions"),
            DENY,
        )?;
        let (op, v) = (cmd.operation, cmd.body);
        match op {
            "deskResync" => {
                a.require("nodes")?;
                const COOLDOWN: i64 = 30;
                let queued = tx
                    .resync_subscription(num(v, "sub_id")?, num(v, "node_id")?, COOLDOWN)
                    .await?;
                Ok(json!({"sync":"pending","deduplicated":!queued,"cooldown_seconds":COOLDOWN}))
            }
            "deskCoverage" => coverage::preview(tx, a, v).await,
            "deskOptions" => {
                if customers(a) {
                    tx.checkout_choices().await
                } else {
                    Ok(json!({"customers":[],"offers":[]}))
                }
            }
            "deskList" if v.get("customer_id").is_some() => {
                ensure(customers(a), DENY)?;
                tx.customer_subs(string(v, "customer_id")?.parse().map_err(|_| BAD)?)
                    .await
            }
            "deskList" | "deskDetail" => list(tx, a, op, v).await,
            "deskDelivery" | "deskTest" | "deskPreview" => delivery::access(tx, a, op, v).await,
            _ => {
                tx.serialize("routing:mutations").await?;
                if op == "deskCreate" {
                    return save(tx, a, None, v).await;
                }
                let id = num(v, "sub_id")?;
                let old = tx
                    .profile_list(vec![id], customers(a), &a.name)
                    .await?
                    .pop()
                    .ok_or(MISSING)?;
                ensure(old["managed"] != true, DENY)?;
                if v.get("revision").is_some() {
                    ensure(v["revision"] == old["revision"], CONFLICT)?
                }
                match op {
                    "deskEdit" => save(tx, a, Some(old), v).await,
                    "deskDelete" => {
                        ensure(v["confirm"] == old["display_name"], BAD)?;
                        tx.retire_subscription(id).await?;
                        Ok(json!({"deleted":true}))
                    }
                    "deskRotate" => {
                        ensure(v["confirmed"] == true, BAD)?;
                        billing::manage(tx, a, "rotate", v).await?;
                        delivery::bind(tx, a, id, old["routing_plan_id"].as_i64()).await?;
                        Ok(json!({"rotated":true}))
                    }
                    _ => Err(MISSING),
                }
            }
        }
    }
}
fn customers(a: &Actor) -> bool {
    crate::config::commerce_enabled()
        && a.can("commerce.customers.read")
        && a.can("commerce.customers.services.read")
        && (a.menus.is_empty() || a.menus.iter().any(|s| s == "commerce.customers"))
}
async fn list(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    let detail = op == "deskDetail";
    let query = if detail {
        json!({"sub_id":num(v,"sub_id")?})
    } else {
        json!({"before":before(v)})
    };
    let raw = billing::manage(tx, a, "subscriptions", &query).await?;
    let records = raw.as_array().ok_or(DOWN)?;
    let ids = records
        .iter()
        .map(|s| num(s, "id"))
        .collect::<Result<Vec<_>>>()?;
    let profiles = tx.profile_list(ids, customers(a), &a.name).await?;
    let plans = tx
        .referenced_plans(
            &profiles
                .iter()
                .filter_map(|p| p["routing_plan_id"].as_i64())
                .collect::<Vec<_>>(),
        )
        .await?;
    let inventory = tx.studio_inventory(a).await?;
    let mut out = vec![];
    for profile in profiles {
        let mut row = records
            .iter()
            .find(|s| s["id"] == profile["id"])
            .ok_or(DOWN)?
            .clone();
        let nodes = inventory
            .iter()
            .filter(|n| coverage::selected(&row, n))
            .cloned()
            .collect::<Vec<_>>();
        let plan = plans.iter().find(|p| profile["routing_plan_id"] == p.id);
        let summary = coverage::summarize(&nodes, plan)?;
        if detail {
            let pending = row["pending"].as_array().ok_or(DOWN)?;
            let mut matrix = vec![];
            for n in inventory
                .iter()
                .filter(|n| coverage::selected(&row, n) || pending.contains(&n["id"]))
            {
                let mut entry = n.clone();
                let reason = if !coverage::selected(&row, n) {
                    "revoking"
                } else if n["enabled"] != true {
                    "disabled"
                } else if n["online"] != true {
                    "offline"
                } else if n["ready"] != true {
                    "deploying"
                } else if n["kernel"] == false {
                    "kernel"
                } else if pending.contains(&n["id"]) {
                    "pending"
                } else if row["active"] != true {
                    "inactive"
                } else {
                    "ready"
                };
                entry["reason"] = json!(reason);
                matrix.push(entry);
            }
            row["nodes_readiness"] = json!(matrix)
        }
        row["owner_kind"] = json!(
            if profile["customer_id"].is_null() && profile["managed"] == false {
                "self"
            } else {
                "mtcloud"
            }
        );
        row["delivery_mode"] = json!(if plan.is_some() {
            "routing"
        } else {
            "nodes_only"
        });
        row["used_bytes"] = json!(num(&row, "up")?.saturating_add(num(&row, "down")?));
        row["quota_bytes"] = row["quota"].clone();
        row["expires_at"] = row["expires"].clone();
        row["reset_period_days"] = json!(num(&row, "period")? as f64 / 86400.);
        for overlay in [summary, profile] {
            row.as_object_mut()
                .ok_or(DOWN)?
                .extend(overlay.as_object().ok_or(DOWN)?.clone());
        }
        out.push(row)
    }
    if detail {
        out.pop().ok_or(MISSING)
    } else {
        Ok(json!(out))
    }
}
async fn save(tx: &Tx, a: &Actor, old: Option<V>, v: &V) -> Result<V> {
    let edit = old.is_some();
    let mut data = old.unwrap_or_else(
        || json!({"node_group_ids":[],"explicit_node_ids":[],"excluded_node_ids":[],"remark":""}),
    );
    data.as_object_mut()
        .ok_or(BAD)?
        .extend(v.as_object().ok_or(BAD)?.clone());
    let name = string(&data, "display_name")?.trim().to_owned();
    ensure(
        name.len() <= 128
            && !name.starts_with("svc-")
            && data["remark"]
                .as_str()
                .is_some_and(|s| s.len() <= 1000 && !s.contains(char::is_control)),
        BAD,
    )?;
    let customer = !data["customer_id"].is_null();
    if customer {
        ensure(customers(a), DENY)?;
    }
    if let Some(owner) = v.get("owner_kind") {
        ensure(
            (owner == "mtcloud" && customer) || (owner == "self" && !customer),
            BAD,
        )?
    }
    if v["delivery_mode"] == "nodes_only" {
        data["routing_plan_id"] = V::Null;
    }
    let plan = data["routing_plan_id"].as_i64();
    if let Some(mode) = v.get("delivery_mode") {
        ensure(
            (mode == "routing" && plan.is_some()) || (mode == "nodes_only" && plan.is_none()),
            BAD,
        )?;
    }
    let summary = coverage::preview(tx, a, &data).await?;
    ensure(summary["total_count"] != 0, conflict("no nodes selected"))?;
    let mut input = json!({"name":name,"groups":[],"nodes":data["explicit_node_ids"]});
    for (source, target) in [
        ("expires_at", "expires"),
        ("quota_bytes", "quota"),
        ("enabled", "enabled"),
        ("sub_id", "sub_id"),
    ] {
        if let Some(value) = v.get(source) {
            input[target] = value.clone();
        }
    }
    if v.get("reset_period_days").is_some() {
        let days = num(v, "reset_period_days")?;
        ensure(days <= 36500, BAD)?;
        input["period"] = json!(days * 86400);
    }
    let saved =
        billing::manage(tx, a, if edit { "editSub" } else { "subscription" }, &input).await?;
    let id = num(&saved, "id")?;
    let route = delivery::bind(tx, a, id, plan).await?;
    tx.save_profile(id, &data, route).await?;
    Ok(json!({"id":id,"coverage":summary}))
}
