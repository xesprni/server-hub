use crate::{
    config::{LOGINS, secret},
    database_error, history, verify,
};
use anyhow::{Result, ensure};
use sqlx::PgConnection;

const OWNERS: &str = include_str!("../sql/owners.sql");
const LOGIN: &str = include_str!("../sql/login.sql");
const SCHEMAS: &str = include_str!("../sql/schemas.sql");
const BRIDGE: &str = include_str!("../sql/bridge.sql");
const HUB: &str = include_str!("../../deploy/runtime.sql");
const PORTAL: &str = include_str!("../../deploy/portal-grants.sql");
const FULFILLMENT: &str = include_str!("../../deploy/fulfillment.sql");
const PROJECTION: &str = include_str!("../sql/projection.sql");

pub(super) fn policy() -> String {
    shared::hash(
        [
            OWNERS,
            LOGIN,
            SCHEMAS,
            BRIDGE,
            HUB,
            PORTAL,
            FULFILLMENT,
            PROJECTION,
            include_str!("../sql/catalog.sql"),
        ]
        .join("\n"),
    )
}

async fn execute(db: &mut PgConnection, stage: &str, sql: &str) -> Result<()> {
    sqlx::raw_sql(sql)
        .execute(db)
        .await
        .map_err(|e| database_error(stage, e))?;
    Ok(())
}

// Reuse the reviewed deployment grants, without psql commands or their
// top-level transaction wrappers. Fail closed on a changed script format.
fn grants(script: &'static str) -> Result<&'static str> {
    let script = script
        .split_once("-- Embedded Hub privileges\n")
        .map(|(_, sql)| sql)
        .or_else(|| script.strip_prefix("\\set ON_ERROR_STOP on\nBEGIN;\n"))
        .and_then(|sql| sql.trim_end().strip_suffix("COMMIT;"))
        .ok_or_else(|| anyhow::anyhow!("invalid embedded grants"))?;
    ensure!(
        !script.lines().any(
            |line| matches!(line.trim(), "BEGIN;" | "COMMIT;" | "ROLLBACK;")
                || line.trim_start().starts_with('\\')
        ),
        "invalid embedded grant transaction"
    );
    Ok(script)
}

pub(super) async fn prepare(db: &mut PgConnection) -> Result<()> {
    execute(db, "bootstrap roles or memberships", OWNERS).await?;
    for (role, key) in LOGINS {
        let need: bool = sqlx::query_scalar(
            "SELECT NOT EXISTS (SELECT FROM pg_authid WHERE rolname=$1
             AND rolcanlogin AND rolpassword IS NOT NULL)",
        )
        .bind(role)
        .fetch_one(&mut *db)
        .await
        .map_err(|e| database_error("login inspection", e))?;
        let password = if need { secret(key)? } else { String::new() };
        sqlx::query(
            "SELECT set_config('bootstrap.login',$1,true),
                    set_config('bootstrap.credential',$2,true)",
        )
        .bind(role)
        .bind(password)
        .execute(&mut *db)
        .await
        .map_err(|e| database_error("login inputs", e))?;
        execute(db, "initialize login", LOGIN).await?;
    }
    sqlx::query(
        "SELECT set_config('bootstrap.credential','',true),
                set_config('bootstrap.relations',$1,true)",
    )
    .bind(verify::HUB.split_whitespace().collect::<Vec<_>>().join(","))
    .execute(&mut *db)
    .await
    .map_err(|e| database_error("legacy relation scope", e))?;
    execute(db, "configure schemas", SCHEMAS).await
}

pub(super) async fn finish(db: &mut PgConnection, upgrading: bool) -> Result<()> {
    let seeded: bool =
        sqlx::query_scalar("SELECT EXISTS(SELECT FROM public.principals WHERE name='admin')")
            .fetch_one(&mut *db)
            .await
            .map_err(|e| database_error("initial administrator", e))?;
    if !seeded {
        let digest = shared::hash(secret("BOOTSTRAP_KEY")?);
        sqlx::query(
            "INSERT INTO public.roles(name, permissions, groups, menus)
            VALUES ('root',ARRAY['admin'],'{}','{}') ON CONFLICT(name) DO NOTHING",
        )
        .execute(&mut *db)
        .await
        .map_err(|e| database_error("initial role", e))?;
        sqlx::query(
            "INSERT INTO public.principals(name,role,secret) VALUES ('admin','root',$1)
            ON CONFLICT(name) DO NOTHING",
        )
        .bind(digest)
        .execute(&mut *db)
        .await
        .map_err(|e| database_error("initial administrator", e))?;
    }
    execute(db, "restore bridge grants", BRIDGE).await?;
    for (stage, sql) in [
        ("Hub grants", HUB),
        ("Portal grants", PORTAL),
        ("fulfillment grants", FULFILLMENT),
    ] {
        execute(db, stage, grants(sql)?).await?;
    }
    execute(db, "migration projection", PROJECTION).await?;
    crate::routing::initialize(db).await?;
    let fingerprint = verify::catalog(db).await?;
    let (hub, portal) = history::expected();
    // The same release may repair ACLs but must never silently accept a
    // structural difference that remains after replaying the reviewed grants.
    let changed = sqlx::query(
        "INSERT INTO hub_bootstrap.state AS s(policy,catalog,hub_count,portal_count)
         VALUES ($1,$2,$3,$4) ON CONFLICT(singleton) DO UPDATE SET
            policy=excluded.policy, catalog=excluded.catalog,
            hub_count=excluded.hub_count, portal_count=excluded.portal_count
         WHERE s.policy<>excluded.policy OR s.catalog=excluded.catalog OR $5",
    )
    .bind(policy())
    .bind(fingerprint)
    .bind(hub)
    .bind(portal)
    .bind(upgrading)
    .execute(db)
    .await
    .map_err(|e| database_error("save bootstrap state", e))?;
    ensure!(
        changed.rows_affected() == 1,
        "unexpected database structure after grants"
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn scripts_share_one_transaction() {
        for script in [HUB, PORTAL, FULFILLMENT] {
            assert!(grants(script).unwrap().contains("GRANT "));
        }
        assert!(grants("COMMIT;").is_err());
    }
}
