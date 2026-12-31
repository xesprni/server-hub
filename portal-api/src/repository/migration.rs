use sqlx::{ConnectOptions, postgres::PgConnectOptions};
pub async fn migrate(url: &str, names: Vec<&str>) -> anyhow::Result<()> {
    let db = url.parse::<PgConnectOptions>()?;
    let mut db = db.disable_statement_logging().connect().await?;
    sqlx::query("SET ROLE portal_owner")
        .execute(&mut db)
        .await?;
    sqlx::query("SET search_path=portal")
        .execute(&mut db)
        .await?;
    let valid: bool = sqlx::query_scalar(
        "SELECT current_schema()='portal' AND session_user='portal_migrator'
            AND current_user='portal_owner' AND NOT EXISTS (
                SELECT FROM pg_class WHERE oid=to_regclass('_sqlx_migrations')
                AND (relowner<>current_user::regrole OR relnamespace<>'portal'::regnamespace))",
    )
    .fetch_one(&mut db)
    .await?;
    anyhow::ensure!(valid, "invalid portal migration context");
    sqlx::migrate!().run(&mut db).await?;
    let complete: bool = sqlx::query_scalar(
        "SELECT bool_and(to_regclass('portal.'||t) IS NOT NULL) FROM unnest($1::text[]) t",
    )
    .bind(names)
    .fetch_one(&mut db)
    .await?;
    anyhow::ensure!(complete, "incomplete commerce schema");
    Ok(())
}
