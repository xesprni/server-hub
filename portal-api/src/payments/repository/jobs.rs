use crate::{domain::*, repository::Store};
use sea_orm::{ConnectionTrait, DbBackend, Statement, Value};
async fn query(db: &Store, sql: &'static str, args: Vec<Value>) -> Result<Option<V>> {
    let tx = db.begin().await?;
    let row = tx
        .connection()
        .query_one(Statement::from_sql_and_values(
            DbBackend::Postgres,
            sql,
            args,
        ))
        .await?
        .ok_or(Error::Unavailable)?;
    let data = row.try_get_by_index(0)?;
    tx.commit().await?;
    Ok(data)
}
pub(in crate::payments) async fn claim(db: &Store, mode: &str) -> Result<Option<V>> {
    query(db, "SELECT portal.claim_payment($1)", vec![mode.into()]).await
}
pub(in crate::payments) async fn channel(db: &Store, id: Uuid) -> Result<V> {
    query(db, "SELECT portal.hook_channel($1)", vec![id.into()])
        .await?
        .ok_or(Error::Missing)
}
pub(in crate::payments) async fn record(
    db: &Store,
    id: Uuid,
    event: String,
    hash: String,
    lookup: String,
) -> Result<()> {
    query(
        db,
        "SELECT to_jsonb(portal.record_hook($1,$2,$3,$4))",
        vec![id.into(), event.into(), hash.into(), lookup.into()],
    )
    .await?;
    Ok(())
}
pub(in crate::payments) async fn finish(db: &Store, j: &V, data: V) -> Result<V> {
    let job = j["job"].as_str().ok_or(Error::Invalid)?;
    let id = match job {
        "event" | "refund" => job,
        _ => "intent",
    };
    let get = |k: &str| {
        j[k].as_str()
            .and_then(|s| s.parse::<Uuid>().ok())
            .ok_or(Error::Invalid)
    };
    query(
        db,
        "SELECT to_jsonb(portal.finish_payment($1,$2,$3,$4))",
        vec![
            job.into(),
            get(id)?.into(),
            get("lease")?.into(),
            data.into(),
        ],
    )
    .await?
    .ok_or(Error::Unavailable)
}
