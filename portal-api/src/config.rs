use std::{env, path::PathBuf};
pub struct Settings {
    pub(crate) sandbox: bool,
    pub(crate) live: bool,
    pub(crate) downloads: Option<String>,
    pub(crate) origin: String,
    pub(crate) key: [u8; 32],
    pub(crate) mailbox: Option<PathBuf>,
    pub(crate) writes: bool,
    pub(crate) proxy: crate::domain::proxy::Proxy,
}
impl Settings {
    pub fn load(bind: std::net::SocketAddr) -> anyhow::Result<Self> {
        let origin = env::var("PORTAL_ORIGIN")?;
        let url = url::Url::parse(&origin)?;
        let local = cfg!(all(feature = "local-mailbox", debug_assertions))
            && env::var("APP_ENV").as_deref() != Ok("production")
            && bind.ip().is_loopback()
            && url.scheme() == "http"
            && url.host_str() == Some("127.0.0.1");
        anyhow::ensure!(
            url.origin().ascii_serialization() == origin && (url.scheme() == "https" || local),
            "invalid portal origin"
        );
        let key = data_encoding::HEXLOWER
            .decode(env::var("PORTAL_KEY")?.as_bytes())
            .ok()
            .and_then(|key| key.try_into().ok())
            .ok_or_else(|| anyhow::anyhow!("invalid encryption key"))?;
        let mailbox = env::var_os("PORTAL_MAILBOX").map(PathBuf::from);
        if let Some(path) = &mailbox {
            anyhow::ensure!(
                local && path.is_absolute() && path.is_dir() && !path.is_symlink(),
                "local delivery forbidden"
            );
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                anyhow::ensure!(
                    path.metadata()?.permissions().mode() & 0o077 == 0,
                    "private mailbox required"
                );
            }
        }
        let sandbox = sandbox_enabled(bind)?;
        anyhow::ensure!(!sandbox || local, "development origin required");
        let downloads = env::var("SUBSCRIPTION_ORIGIN")
            .ok()
            .filter(|s| !s.is_empty());
        if let Some(address) = &downloads {
            let remote = url::Url::parse(address)?;
            anyhow::ensure!(
                remote.origin().ascii_serialization() == *address
                    && (remote.scheme() == "https"
                        || local
                            && remote.scheme() == "http"
                            && remote.host_str() == Some("127.0.0.1")),
                "invalid subscription origin"
            );
        }
        Ok(Self {
            downloads,
            sandbox,
            live: env::var("ALLOW_LIVE_PAYMENTS").as_deref() == Ok("1"),
            proxy: crate::domain::proxy::Proxy::parse(
                &env::var("TRUSTED_PROXY_CIDRS").unwrap_or_default(),
                &env::var("CLIENT_IP_HEADER").unwrap_or_else(|_| "X-Portal-Client-IP".into()),
            )?,
            origin,
            key,
            mailbox,
            writes: env::var("PORTAL_WRITES").as_deref() == Ok("1"),
        })
    }
}

pub fn sandbox_enabled(bind: std::net::SocketAddr) -> anyhow::Result<bool> {
    let enabled = env::var("P2_SANDBOX").as_deref() == Ok("1");
    anyhow::ensure!(
        !enabled
            || (cfg!(all(feature = "sandbox", debug_assertions))
                && bind.ip().is_loopback()
                && env::var("APP_ENV").as_deref() == Ok("development")
                && env::var("ALLOW_LIVE_PAYMENTS").as_deref() != Ok("1")),
        "local sandbox forbidden"
    );
    Ok(enabled)
}
