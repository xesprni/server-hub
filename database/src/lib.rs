//! The only startup path for both backends. No privileged pool is ever created.
mod config;
mod guard;
mod history;
mod privileges;
mod routing;
mod verify;

use anyhow::{Result, ensure};
use config::{Bootstrap, Endpoint};
use sqlx::{Connection, PgConnection, PgPool, postgres::PgPoolOptions};
use std::time::Duration;
use tokio::time::timeout;

fn database_error(stage: &str, error: sqlx::Error) -> anyhow::Error {
    // Server messages, DETAIL and SQLx protocol errors can contain user input and secrets.
    let code = error
        .as_database_error()
        .and_then(|d| d.code())
        .filter(|code| code.len() == 5 && code.bytes().all(|b| b.is_ascii_alphanumeric()));
    match code.as_deref() {
        Some(code) => {
            let hint = match code {
                "3D000" => "database does not exist",
                "28P01" | "28000" => "authentication rejected",
                "42501" => "insufficient privileges",
                "55P03" | "57014" | "25P04" => "database operation or lock timed out",
                _ => "PostgreSQL rejected the operation",
            };
            anyhow::anyhow!("{stage} failed (SQLSTATE {code}) {hint}")
        }
        None => anyhow::anyhow!("{stage} failed"),
    }
}

async fn prepare(
    url: &str,
    role: &'static str,
    required: bool,
    tables: &[&str],
) -> Result<Endpoint> {
    ensure!(
        std::env::var_os("PGOPTIONS").is_none(),
        "PGOPTIONS is not supported"
    );
    let runtime = Endpoint::parse(url, Some(role))?;
    if let Some(settings) = Bootstrap::load(&runtime)? {
        ensure!(
            matches!(role, "hub_app" | "portal_runtime"),
            "bootstrap forbidden for workers"
        );
        timeout(settings.timeout, guard::initialize(settings, tables))
            .await
            .map_err(|_| anyhow::anyhow!("database bootstrap or lock timed out"))??;
    } else {
        ensure!(!required, "migrate requires BOOTSTRAP_DATABASE_URL");
    }

    // A fresh, unprivileged login tests authentication, permissions and both ledgers.
    // Never attempt the bootstrap identity as a fallback if this check fails.
    let mut connection = guard::connect(&runtime.options, "runtime connection", false).await?;
    let result = timeout(Duration::from_secs(15), async {
        session(&mut connection, role)
            .await
            .map_err(|_| anyhow::anyhow!("uninitialized database or unsafe runtime identity"))?;
        guard::read_only(&mut connection, tables).await
    })
    .await
    .map_err(|_| anyhow::anyhow!("runtime database verification timed out"))?;
    connection
        .close()
        .await
        .map_err(|e| database_error("runtime verification close", e))?;
    result?;
    Ok(runtime)
}

pub async fn migrate(url: &str, role: &'static str, tables: &[&str]) -> Result<()> {
    prepare(url, role, true, tables).await?;
    Ok(())
}

pub async fn pool(url: &str, role: &'static str, max: u32) -> Result<PgPool> {
    let runtime = prepare(url, role, false, &[]).await?;
    PgPoolOptions::new()
        .max_connections(max.clamp(1, 128))
        .acquire_timeout(Duration::from_secs(4))
        .after_connect(move |db, _| Box::pin(session(db, role)))
        .connect_with(runtime.options)
        .await
        .map_err(|e| database_error("runtime pool", e))
}

async fn session(db: &mut PgConnection, role: &str) -> sqlx::Result<()> {
    let hub = matches!(role, "hub_app" | "hub_fulfill");
    sqlx::query(if hub {
        "SET search_path=pg_catalog,public,pg_temp"
    } else {
        "SET search_path=pg_catalog,portal,pg_temp"
    })
    .execute(&mut *db)
    .await?;
    let safe: bool = sqlx::query_scalar(
        "SELECT session_user = $1 AND current_user = $1 AND NOT (rolsuper OR rolbypassrls
         OR rolcreaterole OR rolcreatedb OR rolreplication OR rolinherit)
         AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=r.oid)
         AND NOT has_database_privilege(current_database(), 'CREATE,TEMP')
         AND NOT has_schema_privilege('public','CREATE')
         AND NOT has_schema_privilege('portal','CREATE')
         AND has_schema_privilege('public','USAGE') = $2
         AND has_schema_privilege('portal','USAGE')
         FROM pg_roles r WHERE rolname=session_user",
    )
    .bind(role)
    .bind(hub)
    .fetch_one(db)
    .await?;
    if !safe {
        return Err(sqlx::Error::Protocol("unsafe runtime role".into()));
    }
    Ok(())
}
