mod entity;
use crate::{domain::*, repository::Tx};
use sea_orm::{ConnectionTrait, DbBackend, Statement};
pub(super) async fn center(tx: &Tx, c: &Client, op: &str, args: V, key: Option<Uuid>) -> Result<V> {
    tx.read_mode(c.passive).await?;
    let row = tx
        .connection()
        .query_one(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "SELECT portal.service_center($1,$2,$3,$4)",
            [
                c.proof.clone().into(),
                op.to_owned().into(),
                args.into(),
                key.into(),
            ],
        ))
        .await?
        .ok_or(Error::Missing)?;
    Ok(row.try_get_by_index(0)?)
}
pub(super) fn tables() -> Vec<&'static str> {
    entity::names()
}
