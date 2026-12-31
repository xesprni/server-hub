mod challenge;
mod entity;
mod factor;
mod session;
use super::domain::{Session, User};
use crate::{domain::*, repository::Tx};
use c::Column as C;
pub(super) use challenge::*;
use chrono::{Duration, Utc};
use e::Column as E;
use entity::{customers as c, security_events as e};
pub(super) use factor::*;
use sea_orm::{
    ActiveValue::Set, ColumnTrait, EntityTrait, QueryFilter, QueryOrder, QuerySelect,
    sea_query::Expr,
};
pub(super) use session::*;

fn user(m: c::Model) -> User {
    User {
        profile: Profile {
            id: m.id,
            email: m.email,
            nickname: m.nickname,
            locale: m.locale,
            timezone: m.timezone,
            enrolled: m.enrolled,
            revision: m.revision,
        },
        phc: m.password_phc,
        verified: m.verified,
        frozen: m.frozen,
        seed: m.seed,
        pending_until: m.pending_until,
        last_step: m.last_step,
    }
}
pub(super) async fn lookup(tx: &Tx, email: &str) -> Result<Option<User>> {
    Ok(c::Entity::find()
        .filter(C::Email.eq(email))
        .one(tx.connection())
        .await?
        .map(user))
}
pub(super) async fn by_email(tx: &Tx, email: &str) -> Result<Option<User>> {
    Ok(c::Entity::find()
        .filter(C::Email.eq(email))
        .lock_exclusive()
        .one(tx.connection())
        .await?
        .map(user))
}
pub(super) async fn register(tx: &Tx, email: String, locale: String, phc: String) -> Result<Uuid> {
    let id = Uuid::new_v4();
    c::Entity::insert(c::ActiveModel {
        id: Set(id),
        email: Set(email),
        locale: Set(locale),
        password_phc: Set(phc),
        ..Default::default()
    })
    .exec(tx.connection())
    .await?;
    Ok(id)
}
pub(super) async fn verified(tx: &Tx, id: Uuid) -> Result<()> {
    c::Entity::update_many()
        .col_expr(C::Verified, Expr::value(true))
        .filter(C::Id.eq(id))
        .exec(tx.connection())
        .await?;
    Ok(())
}
pub(super) async fn password(tx: &Tx, id: Uuid, phc: String) -> Result<()> {
    c::Entity::update_many()
        .col_expr(C::PasswordPhc, Expr::value(phc))
        .col_expr(
            C::PendingUntil,
            Expr::value(Option::<chrono::DateTime<Utc>>::None),
        )
        .filter(C::Id.eq(id))
        .exec(tx.connection())
        .await?;
    clear_challenges(tx, id).await?;
    revoke_all(tx, id, None).await
}
pub(super) async fn save(tx: &Tx, p: &Profile) -> Result<()> {
    let n = c::Entity::update_many()
        .col_expr(C::Nickname, Expr::value(&p.nickname))
        .col_expr(C::Locale, Expr::value(&p.locale))
        .col_expr(C::Timezone, Expr::value(&p.timezone))
        .col_expr(C::Revision, Expr::value(p.revision + 1))
        .filter(C::Id.eq(p.id))
        .filter(C::Revision.eq(p.revision))
        .exec(tx.connection())
        .await?;
    if n.rows_affected == 1 {
        Ok(())
    } else {
        Err(Error::Conflict)
    }
}
pub(super) async fn record(tx: &Tx, id: Uuid, action: &str) -> Result<()> {
    e::Entity::insert(e::ActiveModel {
        customer_id: Set(id),
        action: Set(action.to_owned()),
        ..Default::default()
    })
    .exec(tx.connection())
    .await?;
    Ok(())
}
pub(super) async fn events(tx: &Tx, id: Uuid) -> Result<V> {
    let rows = e::Entity::find()
        .filter(E::CustomerId.eq(id))
        .order_by_desc(E::CreatedAt)
        .limit(50)
        .all(tx.connection())
        .await?;
    Ok(V::Array(
        rows.into_iter()
            .map(|m| json!({"action":m.action,"at":m.created_at}))
            .collect(),
    ))
}

pub(super) async fn restart_unverified(tx: &Tx, id: Uuid, phc: String) -> Result<()> {
    c::Entity::update_many()
        .col_expr(C::PasswordPhc, Expr::value(phc))
        .filter(C::Id.eq(id))
        .filter(C::Verified.eq(false))
        .exec(tx.connection())
        .await?;
    Ok(())
}
