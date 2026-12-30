//! File contents travel only in bounded Agent tasks. Persistent transfer rows hold metadata.
use crate::{auth::Actor, hosts};
use base64::{Engine, engine::general_purpose::STANDARD};
use hub_api::*;
use shared::{MAX_FILE, PART, digest, relative_file};

async fn create(db: Db<'_>, a: &Actor, v: &V) -> Result<String> {
    let host = key(v, "host")?;
    let service = key(v, "service")?;
    let mode = key(v, "mode")?;
    ensure(matches!(mode, "read" | "write"), BAD)?;
    let h = hosts::check(db, a, host, mode).await?;
    let i = hosts::managed(db, host, service).await?;
    let path = string(v, "path")?;
    ensure(relative_file(path), BAD)?;
    // Bound outstanding metadata and temporary data on a host, including parallel clients.
    sqlx::query("select pg_advisory_xact_lock(hashtext($1))")
        .bind(host)
        .execute(&mut *db)
        .await?;
    let count:i64=sqlx::query_scalar("select count(*) from file_transfers where host=$1 and expires>$2 and state in ('open','committing','inspecting')").bind(host).bind(now()).fetch_one(&mut *db).await?;
    ensure(
        count < setting("MAX_TRANSFERS", 4).min(16),
        Error(
            axum::http::StatusCode::TOO_MANY_REQUESTS,
            "host transfer limit",
        ),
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
    let tid = token();
    sqlx::query("insert into file_transfers values($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)")
        .bind(&tid)
        .bind(&a.name)
        .bind(host)
        .bind(service)
        .bind(path)
        .bind(mode)
        .bind(h.get::<i64, _>("rev"))
        .bind(i.get::<i64, _>("rev"))
        .bind(size)
        .bind(version)
        .bind(expected)
        .bind(now() + setting("TRANSFER_SECONDS", 1800).min(86400))
        .bind(state)
        .execute(db)
        .await?;
    Ok(tid)
}

pub async fn manage(db: Db<'_>, a: &Actor, op: &str, v: &V) -> Result<V> {
    let tid = if op == "transfer" {
        create(db, a, v).await?
    } else {
        key(v, "transfer")?.to_owned()
    };
    let t: V = sqlx::query_scalar(
        "select to_jsonb(f) from file_transfers f where id=$1 and actor=$2 for update",
    )
    .bind(&tid)
    .bind(&a.name)
    .fetch_one(&mut *db)
    .await?;
    let host = key(&t, "host")?;
    let service = key(&t, "service")?;
    let mode = key(&t, "mode")?;
    let h = hosts::check(db, a, host, mode).await?;
    let i = hosts::managed(db, host, service).await?;
    ensure(
        num(&t, "expires")? > now()
            && num(&t, "rev")? == h.get::<i64, _>("rev")
            && num(&t, "instance_rev")? == i.get::<i64, _>("rev"),
        CONFLICT,
    )?;
    let size = num(&t, "size")?;
    let parts = (size + PART - 1) / PART;
    let state = key(&t, "state")?;
    if op == "transferStatus" || op == "transfer" && mode == "write" {
        let steps=rows(sqlx::query("select jsonb_build_object('part',s.part,'task',s.task,'state',t.state,'sha256',s.digest)
            from transfer_steps s join tasks t on s.task=t.id where s.transfer=$1 order by s.part").bind(&tid),db).await?;
        return Ok(json!({"transfer":tid,"chunk":PART,"parts":parts,"meta":t,"steps":steps}));
    }
    if op == "cancelTransfer" {
        ensure(state != "committing" && state != "complete", CONFLICT)?;
        sqlx::query("update file_transfers set state='cancelled' where id=$1")
            .bind(&tid)
            .execute(db)
            .await?;
        return Ok(json!({"state":"cancelled"}));
    }
    let mut args = t.clone();
    args["binding"] = i.get::<V, _>("info")["source"].clone();
    let (action, part, checksum) = match op {
        "transfer" => ("file_meta", -1, ""),
        "finishTransfer" if mode == "write" => ("file_finish", -2, string(&t, "digest")?),
        "putPart" | "getPart" => {
            let p = num(v, "part")?;
            ensure(p < parts, BAD)?;
            args["part"] = json!(p);
            if op == "putPart" && mode == "write" {
                let checksum = string(v, "sha256")?;
                let bytes = STANDARD.decode(string_body(v)?).map_err(|_| BAD)?;
                ensure(
                    bytes.len() as i64 == PART.min(size - p * PART) && hash(&bytes) == checksum,
                    BAD,
                )?;
                args["body"] = v["body"].clone();
                args["checksum"] = json!(checksum);
                ("file_stage", p, checksum)
            } else {
                ensure(mode == "read" && op == "getPart", BAD)?;
                ("file_chunk", p, "")
            }
        }
        _ => return Err(BAD),
    };
    if let Some(step)=sqlx::query("select s.task,s.digest,t.state,t.result is not null available from transfer_steps s join tasks t on t.id=s.task where transfer=$1 and part=$2")
        .bind(&tid).bind(part).fetch_optional(&mut *db).await?{
        ensure(step.get::<&str,_>("digest")==checksum,CONFLICT)?;
        if matches!(step.get::<&str,_>("state"),"queued"|"sent")||step.get::<&str,_>("state")=="success"&&(action!="file_chunk"||step.get::<bool,_>("available")){
            return Ok(response(&tid,step.get("task")));
        }
    }
    ensure(
        state == "open" || action == "file_meta" && state == "inspecting",
        CONFLICT,
    )?;
    if mode == "write" {
        ensure(
            sqlx::query("select 1 from locks where host=$1 and service=$2")
                .bind(host)
                .bind(service)
                .fetch_optional(&mut *db)
                .await?
                .is_none(),
            CONFLICT,
        )?;
    }
    if action == "file_finish" {
        let delivered:i64=sqlx::query_scalar("select count(*) from transfer_steps s join tasks t on t.id=s.task where transfer=$1 and part>=0 and t.state='success'").bind(&tid).fetch_one(&mut *db).await?;
        ensure(delivered == parts, CONFLICT)?;
        sqlx::query("update file_transfers set state='committing' where id=$1")
            .bind(&tid)
            .execute(&mut *db)
            .await?;
    }
    let task:i64=sqlx::query_scalar("insert into tasks(host,actor,op,service,args,deadline,rev,instance_rev) values($1,$2,$3,$4,$5,$6,$7,$8) returning id")
        .bind(host).bind(&a.name).bind(action).bind(service).bind(args)
        .bind(num(&t,"expires")?).bind(num(&t,"rev")?).bind(num(&t,"instance_rev")?).fetch_one(&mut *db).await?;
    sqlx::query("insert into transfer_steps values($1,$2,$3,$4) on conflict(transfer,part) do update set task=$3,digest=$4").bind(&tid).bind(part).bind(task).bind(checksum).execute(db).await?;
    Ok(response(&tid, task))
}
fn response(tid: &str, id: i64) -> V {
    json!({"transfer":tid,"id":id,"url":format!("/tasks/{id}"),"chunk":PART})
}
fn string_body(v: &V) -> Result<&str> {
    v["body"]
        .as_str()
        .filter(|s| s.len() <= ((PART + 2) / 3 * 4) as usize)
        .ok_or(BAD)
}
pub async fn receipt(db: Db<'_>, t: &PgRow, result: &V) -> Result<()> {
    let id = t.get::<i64, _>("id");
    let op = t.get::<&str, _>("op");
    let data = &result["data"];
    let ok = result["ok"] == true;
    if op == "file_meta" && ok {
        let size = num(data, "size")?;
        let digest = string(data, "version")?;
        ensure(size <= MAX_FILE && shared::digest(digest), BAD)?;
        sqlx::query("update file_transfers f set state='open',size=$2,version=$3,digest=$3 from transfer_steps s where f.id=s.transfer and s.task=$1 and f.state='inspecting'").bind(id).bind(size).bind(digest).execute(db).await?;
    } else if op == "file_finish" || op == "file_meta" {
        sqlx::query("update file_transfers f set state=$2 from transfer_steps s where f.id=s.transfer and s.task=$1 and f.state<>'cancelled'").bind(id).bind(if ok{"complete"}else{"failed"}).execute(db).await?;
    }
    Ok(())
}
