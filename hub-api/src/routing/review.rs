//! Receipts are valid for one complete input state. A verified draft is
//! re-sealed against the assigned database identity inside its save transaction.
use super::*;
use domain::{Plan, Source, combine::Compiled, render};
pub fn key(p: &Plan, s: &[Source]) -> String {
    hash(json!([p, plans::manifest(s), (p.id == 0).then_some(&p.reviewer)]).to_string())
}
pub fn package(spec: &domain::Spec, group: &str) -> Result<String> {
    download::seal(
        "template",
        &json!([group, spec.client, spec.profile()]).to_string(),
    )
}
pub fn seal(p: &Plan, s: &[Source]) -> Result<String> {
    let mut clean = p.clone();
    clean.spec.accepted.clear();
    download::seal("decision", &key(&clean, s))
}
pub fn receipt(p: &Plan, s: &[Source], v: &V, actor: &str) -> Result<String> {
    let name = v.get("name").and_then(V::as_str).unwrap_or("").trim();
    let expires = v.get("expires").and_then(V::as_i64).unwrap_or_default();
    let id = v.get("linkId").and_then(V::as_i64).unwrap_or_default();
    let revision = v
        .get("linkRevision")
        .and_then(V::as_i64)
        .unwrap_or_default();
    download::seal(
        "delivery",
        &json!([
            key(p, s),
            actor,
            v["kind"],
            v["format"],
            v["subscription"],
            name,
            expires,
            id,
            revision
        ])
        .to_string(),
    )
}
pub fn for_link(p: &Plan, s: &[Source], l: &domain::Link, a: &Actor) -> Result<String> {
    receipt(
        p,
        s,
        &json!({"kind":l.kind,"format":l.path,"subscription":l.subscription,"name":l.name,"expires":l.expires,"linkId":l.id,"linkRevision":l.revision}),
        &a.name,
    )
}
pub fn blocked(p: &Plan) -> V {
    json!({"state":"blocked","blocking":1,"excluded":p.spec.policy.as_ref().map_or(0,|x|x.excluded.len()),"converted":p.spec.conversions.len(),"terminal":0,"formats":[],"deviceUnverified":p.spec.client=="shadowrocket"})
}
pub fn describe(p: &Plan, s: &[Source], c: &mut Compiled) -> Result<()> {
    let a = &c.report["adaptations"];
    let excluded = a["excluded"].as_array().map_or(0, Vec::len);
    let converted = a["reviewed"].as_u64().unwrap_or_default();
    let terminal = a["terminal"].as_u64().unwrap_or_default();
    let changed = excluded > 0 || converted > 0;
    let stale = a["obsolete"] != 0;
    let mut valid = c.report["valid"] == true && !stale;
    let mut message = None;
    if stale {
        message = Some("review exclusions again");
    }
    if changed && valid && p.spec.proxy_groups.is_none() {
        let proof = seal(p, s)?;
        if p.spec.accepted != proof {
            message = Some("confirm routing changes");
            valid = false;
            c.report["reviewProof"] = json!(proof);
        }
    } else if !changed && !p.spec.accepted.is_empty() {
        message = Some("review exclusions again");
        valid = false;
    }
    if let Some(reason) = message {
        c.report["errors"]
            .as_array_mut()
            .ok_or(DOWN)?
            .push(json!({"reason":reason}));
    }
    let mi = p.spec.client == "mihomo";
    let mut formats = vec![];
    let signing = download::configured() && service::origin().is_ok();
    if c.published.is_some() {
        if p.spec.module_exceptions.is_some() && signing {
            formats.push("module");
        }
    } else if terminal == 0 && excluded == 0 {
        if mi {
            formats.push("classical");
            if c.report["domain"] == true {
                formats.push("domain");
            }
        } else {
            formats.push("list");
            if render::independent(c, &p.spec, "module").is_ok() {
                formats.push("module");
            }
        }
    }
    if p.spec.module_exceptions.is_none() && signing {
        formats.push(if mi { "yaml" } else { "conf" });
    }
    let restricted = rights::restrictions(p, s);
    if !valid || c.report["pendingSources"].is_array() || !restricted.is_empty() {
        formats.clear();
    }
    let state = if !valid {
        "blocked"
    } else if c.report["pendingSources"].is_array() {
        "pending"
    } else if !restricted.is_empty() {
        "restricted"
    } else if changed || terminal > 0 {
        "limited"
    } else {
        "ready"
    };
    c.report["valid"] = json!(valid);
    c.report["health"] = json!({"state":state,"enabled":p.enabled,"unresolved":c.report["unresolved"],"needsReview":stale||message.is_some(),"pendingReview":u64::from(stale||message.is_some()),"blocking":c.report["unsupported"].as_u64().unwrap_or_default(),"excluded":excluded,"converted":converted,"terminal":terminal,"formats":formats,"deviceUnverified":!mi,"mergedOnly":terminal>0||excluded>0});
    if !restricted.is_empty() {
        c.report["health"]["restrictedInputs"] = json!(restricted);
    }
    if p.spec.distribution.is_some() {
        c.report["health"]["mergedOnly"] = json!(true);
    }
    if c.published.is_some() {
        c.report["health"]["pendingSources"] = c.report["pendingSources"].clone();
        c.report["health"]["widened"] = c.report["widened"].clone();
    }
    Ok(())
}
pub fn supports(status: &V, format: &str) -> bool {
    status["state"] != "blocked"
        && status["formats"]
            .as_array()
            .is_some_and(|l| l.iter().any(|f| f == format))
}
