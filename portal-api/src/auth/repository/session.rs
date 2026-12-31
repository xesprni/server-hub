use super::*;
use entity::sessions::{ActiveModel, Column as S, Entity};
fn active() -> sea_orm::Select<Entity> {
    let now = Utc::now();
    Entity::find()
        .filter(S::Revoked.eq(false))
        .filter(S::ExpiresAt.gt(now))
        .filter(S::LastSeen.gt(now - Duration::minutes(30)))
}
pub(in crate::auth) async fn authenticate(tx: &Tx, digest: &[u8]) -> Result<Session> {
    let row = active()
        .filter(S::Digest.eq(digest.to_vec()))
        .one(tx.connection())
        .await?
        .ok_or(Error::Unauthorized)?;
    // Take the same customer lock first as password rotation and operator freezes.
    let user = c::Entity::find_by_id(row.customer_id)
        .lock_exclusive()
        .one(tx.connection())
        .await?
        .filter(|m| m.verified && !m.frozen)
        .map(user)
        .ok_or(Error::Unauthorized)?;
    if active()
        .filter(S::Id.eq(row.id))
        .lock_exclusive()
        .one(tx.connection())
        .await?
        .is_none()
    {
        return Err(Error::Unauthorized);
    }
    if Utc::now() - row.last_seen > Duration::minutes(1) {
        Entity::update_many()
            .col_expr(S::LastSeen, Expr::value(Utc::now()))
            .filter(S::Id.eq(row.id))
            .exec(tx.connection())
            .await?;
    }
    Ok(Session { user, id: row.id })
}
pub(in crate::auth) async fn start(
    tx: &Tx,
    id: Uuid,
    digest: Vec<u8>,
    device: String,
) -> Result<()> {
    Entity::insert(ActiveModel {
        id: Set(Uuid::new_v4()),
        customer_id: Set(id),
        digest: Set(digest),
        device: Set(device),
        expires_at: Set(Utc::now() + Duration::days(7)),
        ..Default::default()
    })
    .exec(tx.connection())
    .await?;
    Ok(())
}
pub(in crate::auth) async fn sessions(tx: &Tx, id: Uuid, current: Uuid) -> Result<V> {
    let rows = active()
        .filter(S::CustomerId.eq(id))
        .order_by_desc(S::LastSeen)
        .all(tx.connection())
        .await?;
    Ok(V::Array(
        rows.into_iter()
            .map(
                |m| json!({"id":m.id,"device":m.device,"current":m.id==current,"seen":m.last_seen}),
            )
            .collect(),
    ))
}
pub(in crate::auth) async fn revoke(tx: &Tx, id: Uuid, session: Uuid) -> Result<()> {
    let r = Entity::update_many()
        .col_expr(S::Revoked, Expr::value(true))
        .filter(S::Id.eq(session))
        .filter(S::CustomerId.eq(id))
        .filter(S::Revoked.eq(false))
        .exec(tx.connection())
        .await?;
    if r.rows_affected == 1 {
        Ok(())
    } else {
        Err(Error::Missing)
    }
}
pub(in crate::auth) async fn revoke_all(tx: &Tx, id: Uuid, keep: Option<Uuid>) -> Result<()> {
    let mut q = Entity::update_many()
        .col_expr(S::Revoked, Expr::value(true))
        .filter(S::CustomerId.eq(id))
        .filter(S::Revoked.eq(false));
    if let Some(keep) = keep {
        q = q.filter(S::Id.ne(keep))
    }
    q.exec(tx.connection()).await?;
    Ok(())
}
