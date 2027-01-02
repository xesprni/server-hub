//! Only advertise selections that have both a grant and a usable payload.
use super::*;

pub(super) async fn availability(tx: &Tx, sources: &[Source], items: &mut [V]) -> Result<()> {
    let mut requested = vec![];
    let mut indexes = std::collections::BTreeMap::new();
    for (s, item) in sources.iter().zip(items) {
        let info = &mut item["summary"];
        info["canDeliver"] = json!(false);
        info["canDeliverDns"] = json!(false);
        if !s.enabled || s.active.is_empty() || info["referenceOnly"] == true {
            continue;
        }
        for dns in [false, true] {
            if let Some(paths) = rights::allowed(&s.origin, dns) {
                info["permittedFiles"] = json!([]);
                for path in paths {
                    requested.push(json!({"id":s.id,"sha":s.active,"dns":dns,"path":path}));
                }
            } else {
                requested.push(json!({"id":s.id,"sha":s.active,"dns":dns}));
            }
        }
        indexes.insert(s.id, info);
    }
    for (id, dns, path) in tx.binding_files(requested).await? {
        let info = indexes.get_mut(&id).ok_or(DOWN)?;
        info[if dns { "canDeliverDns" } else { "canDeliver" }] = json!(true);
        if let Some(path) = path {
            let logical = if dns { format!("dns/{path}") } else { path };
            info["permittedFiles"]
                .as_array_mut()
                .ok_or(DOWN)?
                .push(json!(logical));
        }
    }
    Ok(())
}

pub(super) fn filter(s: &Source, v: &V) -> Result<Option<(bool, Option<Vec<String>>)>> {
    let dns = match v["binding"].as_str() {
        Some("dns") => true,
        Some("route") => false,
        None | Some("") => return Ok(None),
        _ => return Err(BAD),
    };
    let paths = if s.enabled {
        rights::allowed(&s.origin, dns)
    } else {
        Some(vec![])
    };
    Ok(Some((dns, paths)))
}
