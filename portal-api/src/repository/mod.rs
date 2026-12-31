mod migration;
use crate::domain::{Error, Result};
pub use migration::migrate;
use sea_orm::{DatabaseConnection, DatabaseTransaction, SqlxPostgresConnector, TransactionTrait};
use sqlx::{
    ConnectOptions,
    postgres::{PgConnectOptions, PgPoolOptions},
};
use std::time::Duration;

#[derive(Clone)]
pub(crate) struct Store(DatabaseConnection);
pub(crate) struct Tx(DatabaseTransaction);
impl Store {
    pub(crate) async fn connect(url: &str) -> anyhow::Result<Self> {
        let pool = PgPoolOptions::new()
            .max_connections(12)
            .acquire_timeout(Duration::from_secs(4))
            .after_connect(|db, _| {
                Box::pin(async move {
                    sqlx::query("SET search_path=pg_catalog,portal,pg_temp")
                        .execute(&mut *db)
                        .await?;
                    let valid: bool = sqlx::query_scalar(
                        "SELECT current_user='portal_runtime' AND NOT rolsuper
                                AND NOT rolbypassrls AND NOT rolcreaterole AND NOT rolcreatedb
                                AND NOT has_schema_privilege('public','USAGE')
                                AND NOT has_schema_privilege('portal','CREATE')
                                AND has_schema_privilege('portal','USAGE')
                                FROM pg_roles WHERE rolname=current_user",
                    )
                    .fetch_one(db)
                    .await?;
                    if !valid {
                        return Err(sqlx::Error::Protocol("unsafe runtime role".into()));
                    }
                    Ok(())
                })
            })
            .connect_with(url.parse::<PgConnectOptions>()?.disable_statement_logging())
            .await?;
        Ok(Self(SqlxPostgresConnector::from_sqlx_postgres_pool(pool)))
    }
    pub(crate) async fn begin(&self) -> Result<Tx> {
        Ok(Tx(self.0.begin().await?))
    }
}
impl Tx {
    pub(crate) async fn commit(self) -> Result<()> {
        Ok(self.0.commit().await?)
    }
    pub(crate) fn connection(&self) -> &DatabaseTransaction {
        &self.0
    }
}
impl From<sea_orm::DbErr> for Error {
    fn from(e: sea_orm::DbErr) -> Self {
        match e.sql_err() {
            Some(sea_orm::SqlErr::UniqueConstraintViolation(_)) => Self::Conflict,
            _ => Self::Unavailable,
        }
    }
}
