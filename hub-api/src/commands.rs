//! A transaction commits the receipt and effect together. Never cache credentials.
use crate::{auth::Actor, dispatch};
use axum::http::HeaderMap;
use hub_api::*;

pub async fn execute(db: Db<'_>, a: &Actor, op: &str, body: &V, headers: &HeaderMap) -> Result<V> {
    let Some(key) = headers.get("idempotency-key") else {
        return dispatch(db, a, op, body, headers).await;
    };
    ensure(
        matches!(
            op,
            "task"
                | "file"
                | "release"
                | "nodeDeploy"
                | "decide"
                | "reset"
                | "adopt"
                | "newUpgrade"
        ),
        BAD,
    )?;
    let key = key.to_str().map_err(|_| BAD)?;
    ensure(id(key), BAD)?;
    let key_hash = hash(key);
    let body_hash = hash(body.to_string());
    let grant_hash = hash(json!([a.groups, a.perms, a.scope]).to_string());
    sqlx::query("select pg_advisory_xact_lock(hashtext($1))")
        .bind(&key_hash)
        .execute(&mut *db)
        .await?;
    if let Some(r) = sqlx::query(
        "select * from command_keys where actor=$1 and operation=$2 and key_hash=$3 and expires>$4",
    )
    .bind(&a.name)
    .bind(op)
    .bind(&key_hash)
    .bind(now())
    .fetch_optional(&mut *db)
    .await?
    {
        ensure(r.get::<&str, _>("grant_hash") == grant_hash, DENY)?;
        ensure(r.get::<&str, _>("body_hash") == body_hash, CONFLICT)?;
        return Ok(r.get("result"));
    }
    let result = dispatch(db, a, op, body, headers).await?;
    sqlx::query("insert into command_keys values($1,$2,$3,$4,$5,$6,$7) on conflict(actor,operation,key_hash)
        do update set body_hash=excluded.body_hash,grant_hash=excluded.grant_hash,result=excluded.result,expires=excluded.expires")
        .bind(&a.name).bind(op).bind(key_hash).bind(body_hash).bind(grant_hash).bind(&result)
        .bind(now()+setting("IDEMPOTENCY_SECONDS",86400)).execute(db).await?;
    Ok(result)
}
