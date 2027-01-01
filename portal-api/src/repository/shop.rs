use super::Tx;
use crate::domain::*;
use sea_orm::{ConnectionTrait, DbBackend, Statement};
impl Tx {
    // Applies to this read transaction only. The flag can suppress a
    // heartbeat, never authentication, expiry, customer or scope checks.
    pub(crate) async fn read_mode(&self, passive: bool) -> Result<()> {
        if passive {
            self.connection()
                .execute_unprepared("SET LOCAL portal.passive = 'on'")
                .await?;
        }
        Ok(())
    }

    pub(crate) async fn shop(
        &self,
        c: &Client,
        op: &str,
        args: V,
        command: Option<Uuid>,
    ) -> Result<V> {
        self.read_mode(c.passive).await?;
        let mut params = vec![c.proof.clone().into(), op.to_owned().into(), args.into()];
        let sql = if let Some(key) = command {
            params.push(key.into());
            "SELECT portal.shop_write($1,$2,$3,$4)"
        } else {
            "SELECT portal.shop_read($1,$2,$3)"
        };
        let statement = Statement::from_sql_and_values(DbBackend::Postgres, sql, params);
        let row = self
            .connection()
            .query_one(statement)
            .await?
            .ok_or(Error::Unavailable)?;
        Ok(row.try_get_by_index(0)?)
    }
}
