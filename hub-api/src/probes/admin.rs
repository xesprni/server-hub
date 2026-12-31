use super::*;
fn present(h: Host) -> V {
    let mut data = json!(h);
    data["online"] = json!(
        h.seen
            .is_some_and(|seen| seen > now() - setting("OFFLINE_SECONDS", 90))
    );
    data
}
pub(super) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    match op {
        "groups" => {
            a.require("hosts")?;
            return tx.groups(a, after(v)).await;
        }
        "enroll" => {
            a.require("admin")?;
            let s = token();
            tx.enroll(
                key(v, "host")?,
                key(v, "group")?,
                hash(&s),
                now() + setting("ENROLL_SECONDS", 600),
            )
            .await?;
            return Ok(json!({"enrollment":s}));
        }
        "hosts" => {
            ensure(a.can("hosts") || a.can("monitor"), DENY)?;
            let rows = tx.hosts(a, v["after"].as_str().unwrap_or("")).await?;
            return Ok(V::Array(
                rows.into_iter()
                    .filter_map(|h| {
                        if a.can("hosts") {
                            Some(present(h))
                        } else {
                            a.authorize_host(&h, "monitor")
                                .ok()
                                .map(|_| json!({"id":h.id,"grp":h.grp}))
                        }
                    })
                    .collect(),
            ));
        }
        _ => (),
    }
    let host = key(v, "host")?;
    match op {
        "host" if !a.can("hosts") => {
            let h = check(tx, a, host, "monitor").await?;
            return Ok(json!({"id":h.id,"grp":h.grp,"rules":{"probes":h.rules["probes"]}}));
        }
        "host" => return Ok(present(check(tx, a, host, "hosts").await?)),
        "policy" => {
            let h = check(tx, a, host, "admin").await?;
            let caps = names(v, "policy")?;
            ensure(caps.iter().all(|c| h.caps.contains(c)), DENY)?;
            tx.set_policy(host, caps, None).await?;
            tx.cancel_host_parts(host).await?;
        }
        "moveHost" => {
            a.require("admin")?;
            tx.reassign(host, key(v, "group")?).await?;
            tx.cancel_host_parts(host).await?;
        }
        "revoke" => {
            a.require("admin")?;
            tx.revoke(host).await?;
            tx.cancel_host_parts(host).await?;
            release::expire_deployments(tx, Some(host), now()).await?;
        }
        "instances" => {
            check(tx, a, host, "hosts").await?;
            return Ok(json!(tx.instances(host, after(v)).await?));
        }
        "preview" | "adopt" => {
            check(tx, a, host, "adopt").await?;
            let service = key(v, "service")?;
            let i = tx.instance(host, service, true).await?;
            let mut data = json!(i);
            let mut nodes = tx
                .linked_nodes(&[host.to_owned()], service)
                .await?
                .remove(host)
                .unwrap_or_default();
            nodes.sort();
            data["nodes"] = json!(nodes);
            let fingerprint = hash(data.to_string());
            if op == "preview" {
                return Ok(json!({"fingerprint":fingerprint,"instance":data}));
            }
            ensure(fingerprint == string(v, "fingerprint")?, CONFLICT)?;
            tx.adopt(host, service, v["adopted"].as_bool().ok_or(BAD)?)
                .await?;
            tx.cancel_stale_parts(host).await?;
        }
        _ => return Err(MISSING),
    }
    Ok(json!({"ok":true}))
}
