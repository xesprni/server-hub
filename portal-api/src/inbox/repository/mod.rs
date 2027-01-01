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
// Check the indexed proof without touching last_seen or upgrading any locks.
// The inbox function rechecks the current owner and session under its normal
// locks before reading mail. No cursor input is sent with this preflight.
pub(super) async fn authorize_list(tx: &Tx, c: &Client) -> Result<()> {
    tx.connection()
        .query_one(Statement::from_sql_and_values(
            DbBackend::Postgres,
            "SELECT 1 FROM portal.sessions s JOIN portal.customers u ON u.id=s.customer_id
             WHERE s.shop_proof=sha256($1) AND s.digest=$2 AND NOT s.revoked
               AND s.expires_at>clock_timestamp() AND s.last_seen>clock_timestamp()-interval '30 minutes'
               AND u.verified AND NOT u.frozen",
            [c.proof.clone().into(), c.digest.clone().into()],
        ))
        .await?
        .ok_or(Error::Unauthorized)?;
    Ok(())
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
