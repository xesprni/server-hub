use super::*;
pub(super) async fn configure(tx: &Tx, a: &Actor, v: &V) -> Result<V> {
    a.require("policy")?;
    let scope = scope(v)?;
    tx.serialize(&scope).await?;
    let mut targets = names(v, "hosts")?;
    validate_targets(&targets)?;
    if let Some(old) = tx.policy(&scope, true).await? {
        targets.extend(names(&old.settings, "hosts")?)
    }
    let fleet = tx.fleet(&targets).await?;
    for h in &targets {
        a.group(&fleet.get(h).ok_or(MISSING)?.grp)?;
    }
    ensure(
        matches!(key(v, "mode")?, "manual" | "auto" | "approval")
            && matches!(key(v, "strategy")?, "pause" | "all" | "continue" | "manual"),
        BAD,
    )?;
    tx.save_policy(scope, v.clone()).await?;
    Ok(json!({"ok":true}))
}
pub(super) async fn snapshot(tx: &Tx, a: &Actor, id: i64) -> Result<V> {
    prepare(tx, a, id, false).await
}
pub(super) async fn prepare(tx: &Tx, a: &Actor, id: i64, registration: bool) -> Result<V> {
    let asset = tx.artifact(id).await?;
    a.scoped(&asset.scope)?;
    let policy = tx.policy(&asset.scope, false).await?.ok_or(MISSING)?;
    let info = asset.info;
    let settings = policy.settings;
    let service = key(&settings, "service")?;
    let ids = names(&settings, "hosts")?;
    let fleet = tx.fleet(&ids).await?;
    for host in &ids {
        let h = fleet.get(host).ok_or(MISSING)?;
        if registration && settings["mode"] == "approval" && !a.can("deploy") {
            a.require("register")?;
            a.group(&h.grp)?;
            ensure(
                !h.revoked
                    && h.caps.iter().any(|c| c == "deploy")
                    && h.policy.iter().any(|c| c == "deploy"),
                DENY,
            )?;
        } else {
            a.authorize_host(h, "deploy")?;
        }
    }
    let instances = tx.targets(&ids, service).await?;
    let mut links = tx.linked_nodes(&ids, service).await?;
    let mut targets = vec![];
    let mut unsafe_back = info["compatible"] != true;
    for host in &ids {
        let h = &fleet[host];
        ensure(
            h.arch.as_deref() == info["arch"].as_str() && h.os.as_deref() == info["os"].as_str(),
            conflict("incompatible target platform"),
        )?;
        let i = instances.get(host).ok_or(MISSING)?;
        ensure(i.adopted, DENY)?;
        let current = &i.info;
        if current["blocked"] == "source build requires an approved external image" {
            return Err(conflict("Compose source builds need an external image"));
        }
        ensure(
            current["ready"] == true && current["kind"] == info["kind"],
            conflict("runtime unavailable or wrong artifact type"),
        )?;
        if let Some(approved) = current.get("approved") {
            ensure(
                approved[string(&info, "digest")?] == info["config"],
                conflict("artifact or configuration not approved locally"),
            )?;
        }
        unsafe_back |= current["recoverable"] != true;
        targets.push(json!({"host":host,"rev":h.rev,"instance_rev":i.rev,"binding":current["source"],"previous":current["version"],"nodes":links.remove(host).unwrap_or_default()}));
    }
    Ok(
        json!({"scope":asset.scope,"artifact":id,"info":info,"settings":settings,"policy_rev":policy.rev,"targets":targets,"exception":unsafe_back}),
    )
}
pub(crate) async fn valid(tx: &Tx, rid: i64, a: &Actor) -> Result<()> {
    let r = tx.release(rid, false).await?;
    ensure(r.state == "running", CONFLICT)?;
    let mut expected = r.plan;
    let reviewers = ["approve", "exception"]
        .into_iter()
        .filter_map(|role| {
            r.approvals[role]["by"]
                .as_str()
                .map(|name| (role, name.to_owned()))
        })
        .collect::<Vec<_>>();
    if !reviewers.is_empty() {
        let actors = tx
            .actors(
                &reviewers
                    .iter()
                    .map(|(_, name)| name.clone())
                    .collect::<Vec<_>>(),
            )
            .await?;
        let hosts = tx.fleet(&target_names(&expected)?).await?;
        for (role, name) in reviewers {
            let reviewer = actors.iter().find(|u| u.name == name).ok_or(DENY)?;
            reviewer.require(role)?;
            for h in hosts.values() {
                reviewer.group(&h.grp)?;
            }
        }
    }
    let mut actual = snapshot(tx, a, r.artifact).await?;
    expected.as_object_mut().ok_or(BAD)?.remove("recovery");
    for (index, t) in actual["targets"]
        .as_array_mut()
        .ok_or(BAD)?
        .iter_mut()
        .enumerate()
    {
        t["previous"] = expected["targets"][index]["previous"].clone()
    }
    ensure(actual == expected, CONFLICT)
}
