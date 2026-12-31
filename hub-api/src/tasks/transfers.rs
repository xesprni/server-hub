use super::*;
use base64::{Engine, engine::general_purpose::STANDARD};
use shared::{
    digest,
    files::{MAX_FILE, PART, relative_file},
};

async fn create(tx: &Tx, a: &Actor, v: &V) -> Result<String> {
    let host = key(v, "host")?;
    let service = key(v, "service")?;
    let mode = key(v, "mode")?;
    ensure(matches!(mode, "read" | "write"), BAD)?;
    let h = hosts::check(tx, a, host, mode).await?;
    let i = hosts::managed(tx, host, service).await?;
    let path = string(v, "path")?;
    ensure(relative_file(path), BAD)?;
    tx.serialize(host).await?;
    ensure(
        tx.active_transfers(host).await? < setting("MAX_TRANSFERS", 4).min(16) as u64,
        Error(Failure::Busy, "host transfer limit"),
    )?;
    let (size, version, expected, state) = if mode == "write" {
        let size = num(v, "size")?;
        let version = v["version"].as_str().ok_or(BAD)?;
        let expected = string(v, "sha256")?;
        ensure(
            size <= setting("MAX_FILE_BYTES", MAX_FILE).min(MAX_FILE)
                && (version.is_empty() || digest(version))
                && digest(expected),
            BAD,
        )?;
        (size, version, expected, "open")
    } else {
        (0, "", "", "inspecting")
    };
    let id = token();
    tx.create_transfer(Transfer {
        id: id.clone(),
        actor: a.name.clone(),
        host: host.into(),
        service: service.into(),
        path: path.into(),
        mode: mode.into(),
        rev: h.rev,
        instance_rev: i.rev,
        size,
        version: version.into(),
        digest: expected.into(),
        expires: now() + setting("TRANSFER_SECONDS", 1800).min(86400),
        state: state.into(),
    })
    .await?;
    Ok(id)
}
fn checked_part(v: &V, size: i64, part: i64) -> Result<&str> {
    let expected = string(v, "sha256")?;
    let body = v["body"]
        .as_str()
        .filter(|s| s.len() <= ((PART + 2) / 3 * 4) as usize)
        .ok_or(BAD)?;
    let bytes = STANDARD.decode(body).map_err(|_| BAD)?;
    ensure(
        bytes.len() as i64 == PART.min(size - part * PART) && hash(&bytes) == expected,
        BAD,
    )?;
    Ok(expected)
}
pub(super) async fn manage(tx: &Tx, a: &Actor, op: &str, v: &V) -> Result<V> {
    let tid = if op == "transfer" {
        create(tx, a, v).await?
    } else {
        key(v, "transfer")?.to_owned()
    };
    let owner = if op == "cancelTransfer" && a.unrestricted() {
        None
    } else {
        Some(a.name.as_str())
    };
    // Immutable identity lookup takes no row lock. Adoption and data paths then
    // lock host, instance and transfer in that order. Cancellation needs no instance.
    let (host, service) = tx.transfer_identity(&tid, owner).await?;
    let h = tx.host(&host).await?;
    let instance = if op == "cancelTransfer" {
        None
    } else {
        Some(tx.instance(&host, &service, false).await?)
    };
    let t = tx.transfer(&tid, owner).await?;
    if op == "cancelTransfer" {
        ensure(
            t.state != "committing" && (t.mode == "read" || t.state != "complete"),
            CONFLICT,
        )?;
        tx.cancel_parts(&tid).await?;
        return Ok(json!({"state":"cancelled"}));
    }
    a.authorize_host(&h, &t.mode)?;
    let i = instance.ok_or(DENY)?;
    ensure(i.adopted && t.service == service && t.host == host, DENY)?;
    ensure(
        t.expires > now() && t.rev == h.rev && t.instance_rev == i.rev,
        CONFLICT,
    )?;
    let parts = (t.size + PART - 1) / PART;
    if op == "transferStatus" || op == "transfer" && t.mode == "write" {
        let steps = tx.progress(&tid).await?;
        return Ok(json!({"transfer":tid,"chunk":PART,"parts":parts,"meta":t,"steps":steps}));
    }
    ensure(t.state != "cancelled", CONFLICT)?;
    let mut args = json!(t);
    args["binding"] = i.info["source"].clone();
    let (action, part, checksum) = match op {
        "transfer" => {
            args["max_bytes"] = json!(setting("MAX_FILE_BYTES", MAX_FILE).min(MAX_FILE));
            ("file_meta", -1, "")
        }
        "finishTransfer" if t.mode == "write" => ("file_finish", -2, t.digest.as_str()),
        "putPart" | "getPart" => {
            let p = num(v, "part")?;
            ensure(p < parts, BAD)?;
            args["part"] = json!(p);
            if op == "putPart" && t.mode == "write" {
                let checksum = checked_part(v, t.size, p)?;
                args["body"] = v["body"].clone();
                args["checksum"] = json!(checksum);
                ("file_stage", p, checksum)
            } else {
                ensure(op == "getPart" && t.mode == "read", BAD)?;
                ("file_chunk", p, "")
            }
        }
        _ => return Err(BAD),
    };
    let response =
        |id: i64| json!({"transfer":tid,"id":id,"url":format!("/tasks/{id}"),"chunk":PART});
    if let Some(step) = tx.part(&tid, part).await? {
        ensure(step.checksum == checksum, CONFLICT)?;
        if matches!(step.state.as_str(), "queued" | "sent")
            || step.state == "success" && (action != "file_chunk" || step.available)
        {
            return Ok(response(step.id));
        }
    }
    ensure(
        t.state == "open" || action == "file_meta" && t.state == "inspecting",
        CONFLICT,
    )?;
    if t.mode == "write" {
        ensure(!tx.locked(&t.host, &t.service).await?, CONFLICT)?;
        tx.no_uncertain_job(&t.host, &t.service).await?;
    }
    if action == "file_finish" {
        ensure(tx.completed_parts(&tid).await? == parts as u64, CONFLICT)?;
        tx.state_of_transfer(&tid, "committing").await?;
    }
    tx.serialize(&t.host).await?;
    ensure(
        tx.pending(&t.host).await? < setting("MAX_PENDING_TASKS", 128) as u64,
        Error(Failure::Busy, "host queue full"),
    )?;
    let task = tx
        .enqueue(Job {
            host: &t.host,
            actor: &a.name,
            op: action,
            service: &t.service,
            args: args.clone(),
            deadline: t.expires,
            rev: t.rev,
            instance_rev: t.instance_rev,
            release: None,
        })
        .await?;
    if action == "file_finish" {
        inspection::remember(tx, task, &h, &args, action).await?;
    }
    tx.track_part(tid.clone(), part, task, checksum.into())
        .await?;
    Ok(response(task))
}
pub(crate) fn checked_receipt(t: &Task, result: &V) -> V {
    if t.op == "file_chunk" && (num(&t.args, "size").is_err() || key(&t.args, "id").is_err()) {
        return json!({"ok":false,"error":"retired file part"});
    }
    if t.op == "file_meta" && result["ok"] != false {
        let max = setting("MAX_FILE_BYTES", MAX_FILE)
            .min(MAX_FILE)
            .min(t.args["max_bytes"].as_i64().unwrap_or(MAX_FILE));
        let data = &result["data"];
        if result["ok"] != true
            || result["unknown"] == true
            || !data["size"]
                .as_i64()
                .is_some_and(|n| (0..=max).contains(&n))
            || !data["version"].as_str().is_some_and(digest)
        {
            return json!({"ok":false,"error":"file metadata invalid or exceeds configured size limit"});
        }
    }
    result.clone()
}
pub(crate) async fn receipt(tx: &Tx, t: &Task, result: &V) -> Result<()> {
    let ok = result["ok"] == true;
    let data = &result["data"];
    if t.op == "file_meta" && ok {
        let size = num(data, "size")?;
        let version = string(data, "version")?;
        ensure(
            size <= setting("MAX_FILE_BYTES", MAX_FILE).min(MAX_FILE) && digest(version),
            BAD,
        )?;
        tx.transfer_result(
            t.id,
            if size == 0 { "complete" } else { "open" },
            Some((size, version)),
        )
        .await?;
    } else if t.op == "file_chunk" && ok {
        let parts = (num(&t.args, "size")? + PART - 1) / PART;
        if tx.completed_parts(key(&t.args, "id")?).await? == parts as u64 {
            tx.transfer_result(t.id, "complete", None).await?
        }
    } else if !ok || matches!(t.op.as_str(), "file_meta" | "file_finish") {
        tx.transfer_result(t.id, if ok { "complete" } else { "failed" }, None)
            .await?;
    }
    Ok(())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn checksum_and_last_part_length() {
        let b = json!({"body":"YQ==","sha256":hash("a")});
        assert!(checked_part(&b, PART + 1, 1).is_ok());
        assert_eq!(checked_part(&b, PART + 2, 1), Err(BAD));
    }
}
