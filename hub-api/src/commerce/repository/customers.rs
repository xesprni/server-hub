use super::*;
use c::Column as C;
use entity::{customer_directory as c, security_events as e, session_control as s};
fn view(m: c::Model, pii: bool) -> V {
    let address = if pii {
        m.email
    } else {
        format!("{}•••", m.email.chars().next().unwrap_or('*'))
    };
    json!({
        "id":m.id, "email":address, "nickname":pii.then_some(m.nickname),
        "verified":m.verified, "frozen":m.frozen, "enrolled":m.enrolled,
        "locale":m.locale, "timezone":m.timezone, "revision":m.revision, "at":m.created_at
    })
}
pub(in crate::commerce) async fn customers(tx: &Tx, pii: bool, after: Option<Uuid>) -> Result<V> {
    let mut q = c::Entity::find();
    if let Some(id) = after {
        q = q.filter(C::Id.gt(id))
    }
    let rows = q
        .order_by_asc(C::Id)
        .limit(100)
        .all(tx.connection())
        .await?;
    Ok(V::Array(rows.into_iter().map(|m| view(m, pii)).collect()))
}
pub(in crate::commerce) async fn detail(tx: &Tx, id: Uuid, pii: bool) -> Result<V> {
    let m = c::Entity::find_by_id(id)
        .one(tx.connection())
        .await?
        .ok_or(MISSING)?;
    let events = e::Entity::find()
        .filter(e::Column::CustomerId.eq(id))
        .order_by_desc(e::Column::CreatedAt)
        .limit(50)
        .all(tx.connection())
        .await?
        .into_iter()
        .map(|row| json!({"action":row.action,"at":row.created_at}))
        .collect::<Vec<_>>();
    Ok(json!({"customer":view(m,pii),"events":events}))
}
pub(in crate::commerce) async fn restrict(
    tx: &Tx,
    id: Uuid,
    expected: i64,
    frozen: Option<bool>,
) -> Result<V> {
    let row = c::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx.connection())
        .await?
        .ok_or(MISSING)?;
    ensure(
        row.revision == expected && frozen != Some(row.frozen),
        CONFLICT,
    )?;
    let revision = row.revision + 1;
    c::Entity::update_many()
        .col_expr(C::Revision, Expr::value(revision))
        .col_expr(C::Frozen, Expr::value(frozen.unwrap_or(row.frozen)))
        .filter(C::Id.eq(id))
        .exec(tx.connection())
        .await?;
    if frozen != Some(false) {
        s::Entity::update_many()
            .col_expr(s::Column::Revoked, Expr::value(true))
            .filter(s::Column::CustomerId.eq(id))
            .filter(s::Column::Revoked.eq(false))
            .exec(tx.connection())
            .await?;
    }
    let action = match frozen {
        Some(true) => "freeze",
        Some(false) => "unfreeze",
        None => "revoke",
    };
    e::Entity::insert(e::ActiveModel {
        customer_id: Set(id),
        action: Set(action.into()),
        ..Default::default()
    })
    .exec(tx.connection())
    .await?;
    Ok(json!({"id":id,"revision":revision}))
}
