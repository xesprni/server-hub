use crate::database_error;
use anyhow::{Result, bail, ensure};
use sqlx::{
    PgConnection,
    migrate::{Migrate, MigrateError, Migrator},
};

struct Chain {
    schema: &'static str,
    owner: &'static str,
    migrator: Migrator,
}

static HUB: Chain = Chain {
    schema: "public",
    owner: "hub_owner",
    migrator: sqlx::migrate!("../hub-api/migrations"),
};
static PORTAL: Chain = Chain {
    schema: "portal",
    owner: "portal_owner",
    migrator: sqlx::migrate!("../portal-api/migrations"),
};

type Record = (i64, bool, Vec<u8>);

impl Chain {
    // Validate a prefix, not a set. Hub has intentional gaps in version numbers.
    fn validate(&self, rows: &[Record]) -> Result<usize> {
        let schema = self.schema;
        let mut expected = self.migrator.iter();
        for (version, success, checksum) in rows {
            ensure!(*success, "{schema} dirty migration {version}");
            let Some(entry) = expected.next() else {
                bail!("{schema} unexpected migration {version}")
            };
            ensure!(
                entry.version == *version,
                "{schema} non-contiguous migration history at {version}"
            );
            ensure!(
                entry.checksum.as_ref() == checksum,
                "{schema} migration checksum mismatch at {version}"
            );
        }
        Ok(rows.len())
    }

    async fn inspect(&self, db: &mut PgConnection) -> Result<usize> {
        let schema = self.schema;
        let table: Option<bool> = sqlx::query_scalar(
            "SELECT c.relkind='r' AND NOT c.relrowsecurity
                AND (r.rolname=$2 OR ($1='public' AND r.rolname=current_user))
             FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
             JOIN pg_roles r ON r.oid=c.relowner
             WHERE n.nspname=$1 AND c.relname='_sqlx_migrations'",
        )
        .bind(schema)
        .bind(self.owner)
        .fetch_optional(&mut *db)
        .await
        .map_err(|e| database_error("inspect migration owner", e))?;
        match table {
            None => return Ok(0),
            Some(false) => bail!("invalid {schema} migration table or owner"),
            Some(true) => (),
        }
        let sql = format!(
            "SELECT version,success,checksum FROM {schema}._sqlx_migrations ORDER BY version"
        );
        let rows = sqlx::query_as(&sql)
            .fetch_all(db)
            .await
            .map_err(|e| database_error("inspect history", e))?;
        self.validate(&rows)
    }

    async fn upgrade(&self, db: &mut PgConnection, applied: usize) -> Result<()> {
        let Self {
            schema,
            owner,
            migrator,
        } = self;
        if applied == migrator.iter().count() {
            return Ok(());
        }
        // Both identifiers are compile-time constants. Never use a pool here.
        let context = format!("SET LOCAL ROLE {owner}; SET LOCAL search_path={schema}");
        sqlx::raw_sql(&context)
            .execute(&mut *db)
            .await
            .map_err(|e| database_error("migration context", e))?;
        let valid: bool = sqlx::query_scalar("SELECT current_schema()=$1 AND current_user=$2")
            .bind(schema)
            .bind(owner)
            .fetch_one(&mut *db)
            .await
            .map_err(|e| database_error("migration identity", e))?;
        ensure!(valid, "invalid {schema} migration context");
        db.ensure_migrations_table()
            .await
            .map_err(|_| anyhow::anyhow!("cannot initialize {schema} history"))?;
        for entry in migrator.iter().skip(applied) {
            let stage = format!("{schema} migration {}", entry.version);
            ensure!(!entry.no_tx, "{stage} requires a transaction");
            db.apply(entry).await.map_err(|e| match e {
                MigrateError::Execute(e) | MigrateError::ExecuteMigration(e, _) => {
                    database_error(&stage, e)
                }
                _ => anyhow::anyhow!("{stage} failed"),
            })?;
        }
        sqlx::raw_sql("RESET ROLE; SET LOCAL search_path=pg_catalog")
            .execute(db)
            .await
            .map_err(|e| database_error("reset migration identity", e))?;
        Ok(())
    }
}

pub(super) struct Applied {
    hub: usize,
    portal: usize,
}

impl Applied {
    pub fn counts(&self) -> (i64, i64) {
        (self.hub as i64, self.portal as i64)
    }

    pub fn complete(&self) -> bool {
        self.counts() == expected()
    }

    pub async fn upgrade(&self, db: &mut PgConnection) -> Result<()> {
        HUB.upgrade(db, self.hub).await?;
        PORTAL.upgrade(db, self.portal).await
    }
}

pub(super) fn expected() -> (i64, i64) {
    (
        HUB.migrator.iter().count() as i64,
        PORTAL.migrator.iter().count() as i64,
    )
}

pub(super) async fn inspect(db: &mut PgConnection) -> Result<Applied> {
    Ok(Applied {
        hub: HUB.inspect(db).await?,
        portal: PORTAL.inspect(db).await?,
    })
}

pub(super) async fn verify(db: &mut PgConnection) -> Result<()> {
    for chain in [&HUB, &PORTAL] {
        let rows = sqlx::query_as(
            "SELECT version,success,checksum FROM hub_bootstrap.history
             WHERE chain=$1 ORDER BY version",
        )
        .bind(chain.schema)
        .fetch_all(&mut *db)
        .await
        .map_err(|e| database_error("missing or inaccessible migration projection", e))?;
        ensure!(
            chain.validate(&rows)? == chain.migrator.iter().count(),
            "{} migrations are behind",
            chain.schema
        );
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn histories_are_separate_and_require_a_clean_prefix() {
        for (chain, count) in [(&HUB, 19), (&PORTAL, 32)] {
            let mut rows: Vec<_> = chain
                .migrator
                .iter()
                .map(|m| (m.version, true, m.checksum.to_vec()))
                .collect();
            assert_eq!(chain.validate(&rows).unwrap(), count);
            assert!(chain.validate(&rows[1..]).is_err());
            rows[0].1 = false;
            assert!(chain.validate(&rows).is_err());
            rows[0].1 = true;
            rows[0].2[0] ^= 1;
            assert!(chain.validate(&rows).is_err());
        }
        let first = HUB.migrator.iter().next().unwrap();
        assert!(
            PORTAL
                .validate(&[(first.version, true, first.checksum.to_vec())])
                .is_err()
        );
    }
}
