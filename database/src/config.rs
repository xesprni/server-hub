use anyhow::{Result, bail, ensure};
use sqlx::{ConnectOptions, postgres::PgConnectOptions};
use std::{env, time::Duration};
use url::Url;

pub(crate) const LOGINS: [(&str, &str); 5] = [
    ("hub_app", "DB_APP_KEY"),
    ("portal_runtime", "PORTAL_APP_KEY"),
    ("portal_settlement", "SETTLEMENT_KEY"),
    ("portal_hook", "HOOK_KEY"),
    ("hub_fulfill", "FULFILL_KEY"),
];

pub(crate) fn optional(key: &str) -> Result<Option<String>> {
    match env::var(key) {
        Ok(value) => Ok(Some(value)),
        Err(env::VarError::NotPresent) => Ok(None),
        Err(_) => bail!("invalid encoding for {key}"),
    }
}

pub(crate) fn secret(key: &str) -> Result<String> {
    let value = optional(key)?.unwrap_or_default();
    ensure!(
        (32..=256).contains(&value.len()) && !value.contains(char::is_control),
        "missing or invalid {key}"
    );
    Ok(value)
}

fn identifier(value: &str) -> Result<()> {
    ensure!(
        (1..=63).contains(&value.len())
            && value.starts_with(|c: char| c.is_ascii_lowercase() || c == '_')
            && value
                .bytes()
                .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b'_')
            && !value.starts_with("pg_"),
        "invalid database or role identifier"
    );
    Ok(())
}

pub(crate) struct Endpoint {
    pub options: PgConnectOptions,
    pub database: String,
}

impl Endpoint {
    pub fn parse(raw: &str, role: Option<&str>) -> Result<Self> {
        let url = Url::parse(raw).map_err(|_| anyhow::anyhow!("invalid database URL"))?;
        ensure!(
            matches!(url.scheme(), "postgres" | "postgresql")
                && url.host_str().is_some()
                && url.password().is_some_and(|p| !p.is_empty())
                && url.fragment().is_none()
                && url.query_pairs().all(|(key, _)| matches!(
                    key.as_ref(),
                    "sslmode" | "sslrootcert" | "sslcert" | "sslkey" | "application_name"
                ))
                && !raw.contains(char::is_control)
                && !raw.contains("/../")
                && !raw.contains("/./"),
            "invalid database URL or unsafe connection options"
        );
        // URL parsing normalizes dot segments, including percent-encoded dots.
        // Require one literal target component in the original input as well.
        let path = raw
            .split_once("://")
            .and_then(|(_, rest)| rest.split_once('/'))
            .map(|(_, suffix)| suffix.split('?').next().unwrap_or_default());
        ensure!(
            path == url.path().strip_prefix('/'),
            "invalid database identifier"
        );
        let name = url.path().strip_prefix('/').unwrap_or_default();
        identifier(name)?;
        identifier(url.username())?;
        ensure!(
            !matches!(name, "postgres" | "template0" | "template1"),
            "reserved target database"
        );
        if let Some(expected) = role {
            ensure!(
                url.username() == expected && LOGINS.iter().any(|(r, _)| *r == expected),
                "DATABASE_URL requires the designated runtime role"
            );
        } else {
            ensure!(
                !LOGINS.iter().any(|(r, _)| *r == url.username())
                    && !matches!(
                        url.username(),
                        "hub_owner" | "portal_owner" | "hub_migrator" | "portal_migrator"
                    ),
                "invalid bootstrap role"
            );
        }
        let options = raw
            .parse::<PgConnectOptions>()
            .map_err(|_| anyhow::anyhow!("invalid PostgreSQL options"))?
            .disable_statement_logging();
        Ok(Self {
            options,
            database: name.to_owned(),
        })
    }
}

pub(crate) struct Bootstrap {
    pub target: Endpoint,
    pub maintenance: PgConnectOptions,
    pub timeout: Duration,
}

impl Bootstrap {
    pub fn load(runtime: &Endpoint) -> Result<Option<Self>> {
        let Some(raw) = optional("BOOTSTRAP_DATABASE_URL")? else {
            return Ok(None);
        };
        let mut target = Endpoint::parse(&raw, None)?;
        ensure!(
            target.database == runtime.database
                && target.options.get_host() == runtime.options.get_host()
                && target.options.get_port() == runtime.options.get_port(),
            "bootstrap and runtime endpoints must match"
        );
        let name = optional("BOOTSTRAP_MAINTENANCE_DB")?.unwrap_or_else(|| "postgres".to_owned());
        identifier(&name)?;
        ensure!(
            target.database != name && !matches!(name.as_str(), "template0" | "template1"),
            "invalid maintenance database"
        );
        let seconds = optional("BOOTSTRAP_TIMEOUT_SECONDS")?
            .as_deref()
            .unwrap_or("120")
            .parse::<u64>()
            .ok()
            .filter(|n| (1..=3600).contains(n))
            .ok_or_else(|| anyhow::anyhow!("invalid bootstrap timeout"))?;
        // Also bound server-side execution if a client or transport disappears.
        let millis = (seconds * 1000).to_string();
        target.options = target.options.options([
            ("search_path", "pg_catalog"),
            ("statement_timeout", millis.as_str()),
            ("transaction_timeout", millis.as_str()),
        ]);
        let maintenance = target.options.clone().database(&name);
        Ok(Some(Self {
            target,
            maintenance,
            timeout: Duration::from_secs(seconds),
        }))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_are_single_unquoted_ascii_identifiers() {
        for bad in [
            "",
            "2bad",
            "mixedCase",
            "a-b",
            "pg_system",
            "a.b",
            "a\"b",
            "evil;",
            &"a".repeat(64),
        ] {
            assert!(identifier(bad).is_err());
        }
        assert!(identifier("demo_2").is_ok());
    }

    #[test]
    fn runtime_cannot_override_user_or_database() {
        for suffix in [
            "?user=postgres",
            "?options=-crole=postgres",
            "?dbname=wrong",
            "?host=other",
            "%22",
            "/more",
            "/%2e%2e/target",
            "#secret",
        ] {
            let raw = format!("postgres://hub_app:opaque@example.invalid/hub{suffix}");
            assert!(Endpoint::parse(&raw, Some("hub_app")).is_err());
        }
        assert!(
            Endpoint::parse(
                "postgres://postgres:opaque@example.invalid/hub",
                Some("hub_app")
            )
            .is_err()
        );
        assert!(
            Endpoint::parse(
                "postgres://portal_runtime:a%23%40%27@example.invalid/hub?sslmode=require",
                Some("portal_runtime")
            )
            .is_ok()
        );
    }
}
