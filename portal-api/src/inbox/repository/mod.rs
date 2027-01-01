mod entity;
use crate::{domain::*, repository::Tx};
use sea_orm::{ConnectionTrait, DbBackend, EntityName, Statement};
pub(super) fn tables() -> Vec<&'static str> {
    vec![
        entity::announcement_reads::Entity.table_name(),
        entity::announcements::Entity.table_name(),
        entity::inbox_items::Entity.table_name(),
    ]
}
pub(super) async fn call(tx: &Tx, c: &Client, op: &str, args: V) -> Result<V> {
    tx.read_mode(c.passive && op == "list").await?;
    let row = tx
        .connection()
        .query_one(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "SELECT portal.inbox($1,$2,$3)",
            [c.proof.clone().into(), op.to_owned().into(), args.into()],
        ))
        .await?
        .ok_or(Error::Missing)?;
    Ok(row.try_get_by_index(0)?)
}
