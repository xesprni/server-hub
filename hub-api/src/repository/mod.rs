//! PostgreSQL adapter. Connections and SeaORM records never cross this boundary.
mod audit_idempotency;
mod batches;
mod credentials;
mod display;
mod entity;
mod files;
mod fleet;
mod identity;
mod inventory;
mod jobs;
mod live;
mod maintenance;
mod meter;
mod monitor;
mod recovery;
mod rollouts;
mod servers;
mod subscriptions_repo;
mod trends;
use crate::domain::*;
use entity::*;
use sea_orm::Order;
use sea_orm::sea_query::{Alias, SimpleExpr};
use sea_orm::{
    ActiveValue::Set,
    ColumnTrait, Condition, ConnectionTrait, DatabaseConnection, DatabaseTransaction, DbBackend,
    DbErr, EntityTrait, FromQueryResult, JoinType, QueryFilter, QueryOrder, QuerySelect,
    QueryTrait, RelationTrait, SqlErr, Statement, TransactionTrait, Value,
    sea_query::{Expr, OnConflict},
};
use sqlx::ConnectOptions;
/// Scope filtering happens in the SELECT, before pagination.
fn permitted_targets(a: &Actor, member: SimpleExpr) -> SimpleExpr {
    let excluded = hosts::Entity::find()
        .select_only()
        .column(hosts::Column::Id)
        .filter(member)
        .filter(hosts::Column::Grp.is_not_in(&a.groups));
    Expr::exists(excluded.into_query()).not()
}
use std::time::Duration;

#[derive(Clone)]
pub struct Store(DatabaseConnection);
pub struct Tx(DatabaseTransaction);
impl Store {
    pub async fn connect(url: &str, max: u32, migrate: bool) -> anyhow::Result<Self> {
        let options = url
            .parse::<sqlx::postgres::PgConnectOptions>()?
            .disable_statement_logging();
        let pool = sqlx::postgres::PgPoolOptions::new()
            .max_connections(max.clamp(1, 128))
            .acquire_timeout(Duration::from_secs(4))
            .connect_with(options)
            .await?;
        if migrate {
            sqlx::migrate!().run(&pool).await?
        }
        Ok(Self(
            sea_orm::SqlxPostgresConnector::from_sqlx_postgres_pool(pool),
        ))
    }
    pub async fn begin(&self) -> Result<Tx> {
        Ok(Tx(self.0.begin().await?))
    }
    pub async fn ready(&self) -> Result<()> {
        hosts::Entity::find()
            .select_only()
            .column(hosts::Column::Id)
            .into_tuple::<String>()
            .one(&self.0)
            .await?;
        Ok(())
    }
}
impl Tx {
    pub async fn commit(self) -> Result<()> {
        Ok(self.0.commit().await?)
    }
    pub async fn rollback(self) -> Result<()> {
        Ok(self.0.rollback().await?)
    }
    // Serializes admission checks even when the row does not yet exist.
    pub async fn serialize(&self, key: &str) -> Result<()> {
        self.0
            .execute(statement(
                "select pg_advisory_xact_lock(hashtext($1))",
                [key.into()],
            ))
            .await?;
        Ok(())
    }
}
fn statement(query: &'static str, params: impl IntoIterator<Item = Value>) -> Statement {
    Statement::from_sql_and_values(DbBackend::Postgres, query, params)
}
async fn projection(
    db: &impl ConnectionTrait,
    query: &'static str,
    params: impl IntoIterator<Item = Value>,
) -> Result<Vec<V>> {
    db.query_all(statement(query, params))
        .await?
        .into_iter()
        .map(|r| r.try_get_by_index(0).map_err(Error::from))
        .collect()
}
impl From<DbErr> for Error {
    fn from(e: DbErr) -> Self {
        if matches!(e, DbErr::RecordNotFound(_)) {
            return MISSING;
        }
        match e.sql_err() {
            Some(SqlErr::UniqueConstraintViolation(_)) => CONFLICT,
            Some(SqlErr::ForeignKeyConstraintViolation(_)) => BAD,
            _ => DOWN,
        }
    }
}
fn saved(affected: u64) -> Result<()> {
    ensure(affected == 1, MISSING)
}
