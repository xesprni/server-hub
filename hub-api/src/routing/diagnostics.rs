use super::*;
use plans::{manifest, parse, resolve_sources};
async fn preview_checked(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    let plan = if v.get("spec").is_some() {
        parse(a, v)?
    } else {
        tx.routing_plan(num(v, "plan")?, false).await?
    };
    let plan = outlets::requested(plan, v);
    let sources = resolve_sources(tx, a, &plan).await?;
    let data = prepare::preview(&plan, &sources)?;
    let mut result = data.report.clone();
    if let Some(policy) = result["policy"].as_object_mut() {
        policy.remove("origins");
    }
    let outcome = outlets::live(tx, a, &plan, &sources, data.report["health"].clone()).await?;
    outcome.present(&mut result, plan.spec.client == "mihomo")?;
    let extra = domain::inspector::conflicts(&plan.spec, outcome.resolved.as_deref());
    if let Some(list) = result["conflicts"].as_array_mut() {
        list.extend(extra);
    }
    if v["kind"] == "rules" {
        for key in ["groupPreview", "groupResolution", "policy"] {
            result.as_object_mut().ok_or(DOWN)?.remove(key);
        }
    }
    if result["valid"] == true
        && let Some(rules) = result["policy"]["rules"].as_array()
    {
        let mut lines = rules
            .iter()
            .map(|x| x.as_str().unwrap_or_default().to_owned())
            .collect::<Vec<_>>();
        domain::proxy::rename_rules(&plan.spec, &mut lines)?;
        result["policy"]["rules"] = json!(lines);
    }
    result["versions"] = manifest(&sources);
    result["revision"] = json!(plan.revision);
    if matches!(
        outcome.health["state"].as_str(),
        Some("pending" | "restricted")
    ) {
        result["canSave"] =
            json!(v["kind"] == "plan" && result["valid"] == true && a.can("routing"));
        result["valid"] = json!(false);
        return Ok(result);
    }
    if result["valid"] == true && v["kind"] != "plan" {
        ensure(plan.enabled, CONFLICT)?;
        let fmt = key(v, "format")?;
        if !review::supports(&outcome.health, fmt) {
            result["valid"] = json!(false);
            result["health"]["state"] = json!("blocked");
            result["health"]["formats"] = json!([]);
            result["errors"] = json!([{"reason":"format not supported for selected rules"}]);
            return Ok(result);
        }
        let doc = service::preview(tx, a, &plan, &data, v, outcome.resolved.as_deref()).await?;
        let doc = notices::document(doc, &sources, &plan.spec, data.resources());
        if result["health"]["state"] == "limited"
            || plan.spec.proxy_groups.is_some()
            || (v["kind"] == "merged" && !plan.spec.node_group_ids.is_empty())
        {
            result["deliveryProof"] = json!(review::receipt(&plan, &sources, v, &a.name)?);
        }
        result["preview"] = json!(doc.body.chars().take(5000).collect::<String>());
        result["format"] = json!(doc.format);
    }
    Ok(result)
}
pub(super) async fn preview(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    match preview_checked(tx, a, v).await {
        Ok(report) => Ok(report),
        Err(e) => failure(e, v),
    }
}
pub(super) fn failure(e: Error, v: &V) -> Result<V> {
    match Err(e) {
        Err(e) if (e == DENY || e == MISSING) && v.get("spec").is_none() => Err(DENY),
        Err(e) if e == BAD || e == MISSING || e.0 == Failure::Conflict => Ok(
            json!({"valid":false,"health":{"state":"blocked","blocking":1,"formats":[]},"errors":[{"reason":e.1}],"versions":[]}),
        ),
        other => other,
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn preserve_preflight_failures() {
        for cause in [Error(Failure::Busy, "routing busy"), DOWN] {
            assert_eq!(failure(cause, &json!({"spec":{}})).unwrap_err(), cause);
        }
        for denied in [DENY, MISSING] {
            assert_eq!(failure(denied, &json!({"plan":7})).unwrap_err(), DENY);
        }
    }
}
