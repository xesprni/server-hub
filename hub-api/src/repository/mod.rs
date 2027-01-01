//! PostgreSQL adapter. Connections and SeaORM records never cross this boundary.
mod audit_idempotency;
mod entity;
use crate::domain::*;
use entity::*;
pub(crate) use sea_orm::Order;
pub(crate) use sea_orm::sea_query::{Alias, SimpleExpr};
pub(crate) use sea_orm::{
    ActiveValue::Set,
    ColumnTrait, Condition, ConnectionTrait, DatabaseConnection, DatabaseTransaction, DbBackend,
    DbErr, EntityTrait, FromQueryResult, JoinType, QueryFilter, QueryOrder, QuerySelect,
    QueryTrait, RelationTrait, SqlErr, Statement, TransactionTrait, Value,
    sea_query::{Expr, OnConflict},
};

pub async fn migrate(url: &str) -> anyhow::Result<()> {
    hub_database::migrate(url, "hub_app", &[]).await
}

#[derive(Clone)]
pub struct Store(DatabaseConnection);
impl Store {
    pub(crate) fn connection(&self) -> &DatabaseConnection {
        &self.0
    }
}
pub struct Tx(DatabaseTransaction);
impl Tx {
    pub(crate) fn connection(&self) -> &DatabaseTransaction {
        &self.0
    }
}
impl Store {
    pub async fn connect(url: &str, max: u32, role: &'static str) -> anyhow::Result<Self> {
        let pool = hub_database::pool(url, role, max).await?;
        Ok(Self(
            sea_orm::SqlxPostgresConnector::from_sqlx_postgres_pool(pool),
        ))
    }
    // Issuer and role rows retain their shared locks. PostgreSQL disallows FOR SHARE in read-only mode.
    pub(crate) async fn snapshot(&self) -> Result<Tx> {
        Ok(Tx(self
            .0
            .begin_with_config(Some(sea_orm::IsolationLevel::RepeatableRead), None)
            .await?))
    }
    pub async fn begin(&self) -> Result<Tx> {
        Ok(Tx(self.0.begin().await?))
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
pub(crate) fn statement(query: &'static str, params: impl IntoIterator<Item = Value>) -> Statement {
    Statement::from_sql_and_values(DbBackend::Postgres, query, params)
}
pub(crate) async fn projection(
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
        use sea_orm::RuntimeErr;
        if let DbErr::Query(RuntimeErr::SqlxError(sqlx::Error::Database(d)))
        | DbErr::Exec(RuntimeErr::SqlxError(sqlx::Error::Database(d))) = &e
        {
            match d.code().as_deref() {
                Some("P4001") => return INSUFFICIENT_FUNDS,
                Some("P4015") => return RETURN_EVIDENCE,
                Some("P4016") => return RETURN_CONFLICT,
                Some("P4010") => return REFUND_LIMIT,
                Some("P4011") => return FULL_REFUND,
                Some("P4012") => return EXTERNAL_SHARE,
                Some("P4014") => return DUPLICATE_TRANSFER,
                Some("P4003")
                    if matches!(
                        d.message(),
                        "later term exists" | "renewal exists" | "term in use" | "reversal pending"
                    ) =>
                {
                    return RENEWAL_CONFLICT;
                }
                Some("P4003") if d.message() == "claimed or mismatched receipt" => {
                    return DUPLICATE_TRANSFER;
                }
                Some("23505")
                    if d.constraint().is_some_and(|s| {
                        s.starts_with("wise_reviews_") || s == "one_wise_proposal"
                    }) =>
                {
                    return DUPLICATE_TRANSFER;
                }
                Some("P4003" | "40001" | "40P01") => return CONFLICT,
                Some("P4004" | "P0002") => return MISSING,
                Some("42501") => return DENY,
                Some("22023" | "22P02" | "23514" | "22003") => return BAD,
                _ => {}
            }
        }
        match e.sql_err() {
            Some(SqlErr::UniqueConstraintViolation(_)) => CONFLICT,
            Some(SqlErr::ForeignKeyConstraintViolation(_)) => BAD,
            _ => DOWN,
        }
    }
}
pub(crate) fn saved(affected: u64) -> Result<()> {
    ensure(affected == 1, MISSING)
}

pub(crate) trait Credentials {
    async fn identify(&self, digest: &str, personal: bool) -> Result<Actor>;
}

pub(crate) trait Readiness {
    async fn ready(&self) -> Result<()>;
}
