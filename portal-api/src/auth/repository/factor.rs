use super::*;
use entity::recovery_codes as r;
pub(in crate::auth) async fn stage(tx: &Tx, id: Uuid, cipher: Vec<u8>) -> Result<()> {
    c::Entity::update_many()
        .col_expr(C::Seed, Expr::value(cipher))
        .col_expr(
            C::PendingUntil,
            Expr::value(Utc::now() + Duration::minutes(10)),
        )
        .col_expr(C::LastStep, Expr::value(-1i64))
        .filter(C::Id.eq(id))
        .exec(tx.connection())
        .await?;
    Ok(())
}
pub(in crate::auth) async fn advance(tx: &Tx, id: Uuid, step: i64) -> Result<()> {
    c::Entity::update_many()
        .col_expr(C::LastStep, Expr::value(step))
        .filter(C::Id.eq(id))
        .exec(tx.connection())
        .await?;
    Ok(())
}
pub(in crate::auth) async fn configure(tx: &Tx, id: Uuid, codes: Vec<Vec<u8>>) -> Result<()> {
    let mut q = c::Entity::update_many()
        .col_expr(C::Enrolled, Expr::value(!codes.is_empty()))
        .col_expr(
            C::PendingUntil,
            Expr::value(Option::<chrono::DateTime<Utc>>::None),
        );
    if codes.is_empty() {
        q = q.col_expr(C::Seed, Expr::value(Option::<Vec<u8>>::None))
    }
    q.filter(C::Id.eq(id)).exec(tx.connection()).await?;
    r::Entity::delete_many()
        .filter(r::Column::CustomerId.eq(id))
        .exec(tx.connection())
        .await?;
    for digest in codes {
        r::Entity::insert(r::ActiveModel {
            customer_id: Set(id),
            digest: Set(digest),
        })
        .exec_without_returning(tx.connection())
        .await?;
    }
    Ok(())
}
pub(in crate::auth) async fn recover(tx: &Tx, id: Uuid, digest: Vec<u8>) -> Result<bool> {
    Ok(r::Entity::delete_by_id((id, digest))
        .exec(tx.connection())
        .await?
        .rows_affected
        == 1)
}
