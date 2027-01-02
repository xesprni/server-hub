//! CREATE DATABASE is non-transactional. All subsequent writes share one
//! target transaction. A second lock on the common maintenance DB serializes
//! cluster-wide roles across different target databases (always taken first).
use crate::{config::Bootstrap, database_error, history, privileges, verify};
use anyhow::{Result, bail};
use sqlx::{ConnectOptions, Connection, PgConnection, postgres::PgConnectOptions};
use std::time::Duration;
use tokio::time::{sleep, timeout};

const ATTEMPTS: u32 = 7;
const LOCK: &str = "SELECT pg_advisory_xact_lock(hashtextextended('server-hub.bootstrap', 0))";

pub(super) async fn connect(
    options: &PgConnectOptions,
    stage: &'static str,
    creating: bool,
) -> Result<PgConnection> {
    for attempt in 1..=ATTEMPTS {
        match timeout(Duration::from_secs(3), options.connect()).await {
            Ok(Ok(db)) => return Ok(db),
            Ok(Err(error)) => {
                let code = error.as_database_error().and_then(|e| e.code());
                let transient = matches!(error, sqlx::Error::Io(_))
                    || matches!(code.as_deref(), Some("57P03" | "57P01" | "53300"))
                    || (creating && code.as_deref() == Some("3D000"));
                if !transient || attempt == ATTEMPTS {
                    return Err(database_error(stage, error));
                }
            }
            Err(_) if attempt == ATTEMPTS => bail!("{stage} timed out"),
            Err(_) => (),
        }
        let delay = (100u64 << (attempt - 1)).min(1600);
        eprintln!("{stage} unavailable (attempt {attempt}/{ATTEMPTS}), retrying in {delay}ms");
        sleep(Duration::from_millis(delay)).await;
    }
    unreachable!()
}

async fn lock(db: &mut PgConnection) -> Result<()> {
    sqlx::query("SET LOCAL search_path=pg_catalog")
        .execute(&mut *db)
        .await
        .map_err(|e| database_error("pin bootstrap search path", e))?;
    sqlx::query(LOCK)
        .execute(db)
        .await
        .map_err(|e| database_error("bootstrap advisory lock", e))?;
    Ok(())
}

pub(super) async fn initialize(settings: Bootstrap, tables: &[&str]) -> Result<()> {
    let mut maintenance = connect(&settings.maintenance, "maintenance connection", false).await?;
    let name = &settings.target.database;
    let exists: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT FROM pg_catalog.pg_database WHERE datname=$1)")
            .bind(name)
            .fetch_one(&mut maintenance)
            .await
            .map_err(|e| database_error("database lookup", e))?;
    if !exists {
        // Identifier was strictly checked before the first connection. Never
        // suppress errors other than the two concurrent catalog insert races.
        let create = format!("CREATE DATABASE \"{name}\"");
        if let Err(e) = sqlx::query(&create).execute(&mut maintenance).await
            && !matches!(
                e.as_database_error().and_then(|e| e.code()).as_deref(),
                Some("42P04" | "23505")
            )
        {
            return Err(database_error("create database", e));
        }
    }
    let mut cluster = maintenance
        .begin()
        .await
        .map_err(|e| database_error("maintenance transaction", e))?;
    lock(&mut cluster).await?;
    let options = settings.target.options.statement_cache_capacity(0);
    let mut target = connect(&options, "bootstrap target connection", true).await?;
    let mut tx = target
        .begin()
        .await
        .map_err(|e| database_error("bootstrap transaction", e))?;
    lock(&mut tx).await?;
    // Transaction-scoped locks also disappear on error, timeout or cancellation
    // because these are direct connections, never returned to a pool.
    let applied = history::inspect(&mut tx).await?;
    if !verify::current(&mut tx, applied.counts()).await? {
        // Fence older Hub writers before any ACL or routing table locks.
        sqlx::query("SELECT pg_advisory_xact_lock(hashtext('routing:mutations'))")
            .execute(&mut *tx)
            .await
            .map_err(|e| database_error("routing upgrade lock", e))?;
        privileges::prepare(&mut tx).await?;
        applied.upgrade(&mut tx).await?;
        privileges::finish(&mut tx, !applied.complete()).await?;
    }
    verify::complete(&mut tx, tables).await?;
    tx.commit()
        .await
        .map_err(|e| database_error("bootstrap commit", e))?;
    target
        .close()
        .await
        .map_err(|e| database_error("bootstrap close", e))?;
    cluster
        .commit()
        .await
        .map_err(|e| database_error("maintenance commit", e))?;
    maintenance
        .close()
        .await
        .map_err(|e| database_error("maintenance close", e))?;
    Ok(())
}

pub(super) async fn read_only(db: &mut PgConnection, tables: &[&str]) -> Result<()> {
    let mut tx = db
        .begin()
        .await
        .map_err(|e| database_error("verification transaction", e))?;
    sqlx::raw_sql(
        "SET TRANSACTION READ ONLY; SET LOCAL search_path=pg_catalog;
        SELECT pg_advisory_xact_lock_shared(hashtextextended('server-hub.bootstrap', 0))",
    )
    .execute(&mut *tx)
    .await
    .map_err(|e| database_error("read-only verification lock", e))?;
    verify::complete(&mut tx, tables).await?;
    tx.commit()
        .await
        .map_err(|e| database_error("verification commit", e))?;
    Ok(())
}
