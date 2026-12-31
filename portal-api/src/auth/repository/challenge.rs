use super::*;
use entity::{challenges as v, rate_limits as r};
use sea_orm::{ConnectionTrait, DbBackend, Statement, sea_query::OnConflict};
use v::Column as F;

pub(in crate::auth) async fn take(
    tx: &Tx,
    bucket: Vec<u8>,
    seconds: i64,
    max: i32,
) -> Result<bool> {
    let db = tx.connection();
    let query = Statement::from_sql_and_values(
        DbBackend::Postgres,
        include_str!("sql/rate.sql"),
        [bucket.into(), seconds.into()],
    );
    let hits: i32 = db
        .query_one(query)
        .await?
        .ok_or(Error::Unavailable)?
        .try_get("", "hits")?;
    if hits == 1 {
        r::Entity::delete_many()
            .filter(r::Column::ResetAt.lt(Utc::now()))
            .exec(db)
            .await?;
    }
    Ok(hits <= max)
}
pub(in crate::auth) async fn issue(
    tx: &Tx,
    id: Uuid,
    purpose: &str,
    digest: Vec<u8>,
) -> Result<bool> {
    let now = Utc::now();
    if v::Entity::find_by_id((id, purpose.to_owned()))
        .one(tx.connection())
        .await?
        .is_some_and(|m| now - m.sent_at < Duration::seconds(60))
    {
        return Ok(false);
    }
    v::Entity::insert(v::ActiveModel {
        customer_id: Set(id),
        purpose: Set(purpose.into()),
        digest: Set(digest),
        expires_at: Set(now + Duration::minutes(10)),
        sent_at: Set(now),
        attempts: Set(0),
    })
    .on_conflict(
        OnConflict::columns([F::CustomerId, F::Purpose])
            .update_columns([F::Digest, F::ExpiresAt, F::SentAt, F::Attempts])
            .to_owned(),
    )
    .exec_without_returning(tx.connection())
    .await?;
    Ok(true)
}
// A valid first read reserves nothing while the password worker runs.
pub(in crate::auth) async fn proof(
    tx: &Tx,
    id: Uuid,
    purpose: &str,
    digest: &[u8],
    consume_version: Option<chrono::DateTime<Utc>>,
) -> Result<Option<chrono::DateTime<Utc>>> {
    use subtle::ConstantTimeEq;
    let key = (id, purpose.to_owned());
    let Some(row) = v::Entity::find_by_id(key.clone())
        .lock_exclusive()
        .one(tx.connection())
        .await?
    else {
        return Ok(None);
    };
    if consume_version.is_some_and(|version| version != row.sent_at) {
        return Ok(None);
    }
    let ok = row.expires_at > Utc::now() && bool::from(row.digest.ct_eq(digest));
    if ok && consume_version.is_none() {
        return Ok(Some(row.sent_at));
    }
    if ok || row.attempts >= 4 || row.expires_at <= Utc::now() {
        v::Entity::delete_by_id(key).exec(tx.connection()).await?;
    } else {
        v::Entity::update_many()
            .col_expr(F::Attempts, Expr::value(row.attempts + 1))
            .filter(F::CustomerId.eq(id))
            .filter(F::Purpose.eq(purpose))
            .exec(tx.connection())
            .await?;
    }
    Ok(ok.then_some(row.sent_at))
}
pub(in crate::auth) async fn clear_challenges(tx: &Tx, id: Uuid) -> Result<()> {
    v::Entity::delete_many()
        .filter(F::CustomerId.eq(id))
        .exec(tx.connection())
        .await?;
    Ok(())
}
