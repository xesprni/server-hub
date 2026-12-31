use crate::{domain::*, repository::Tx};
pub(crate) async fn check(tx: &Tx, a: &Actor, host: &str, cap: &str) -> Result<Host> {
    a.require(cap)?;
    let h = tx.host(host).await?;
    a.authorize_host(&h, cap)?;
    Ok(h)
}
pub(crate) async fn managed(tx: &Tx, host: &str, service: &str) -> Result<Instance> {
    let i = tx.instance(host, service, false).await?;
    ensure(i.adopted, DENY)?;
    Ok(i)
}

mod domain;
pub(crate) use domain::{Host, Instance, MonitorHost, RegisteredAgent};
pub(crate) use repository::scope;
mod repository;
/// The probes use case must call TransferLifecycle::cancel_host_parts on the same
/// transaction after set_policy, revoke or reassign, before releasing host locks.
pub(crate) trait Fleet {
    async fn host(&self, key: &str) -> Result<Host>;
    async fn host_for_update(&self, key: &str) -> Result<Host>;
    async fn fleet(&self, keys: &[String]) -> Result<std::collections::HashMap<String, Host>>;
    async fn hosts(&self, a: &Actor, after: &str) -> Result<Vec<Host>>;
    async fn groups(&self, a: &Actor, after: &str) -> Result<V>;
    async fn enroll(&self, key: &str, group: &str, hash: String, expires: i64) -> Result<()>;
    async fn register(&self, v: RegisteredAgent<'_>) -> Result<String>;
    async fn heartbeat(&self, secret: &str, version: Option<&str>) -> Result<Host>;
    async fn set_policy(
        &self,
        key: &str,
        policy: Vec<String>,
        caps: Option<Vec<String>>,
    ) -> Result<()>;
    async fn set_rules(&self, key: &str, rules: V) -> Result<()>;
    async fn revoke(&self, key: &str) -> Result<()>;
    async fn reassign(&self, key: &str, group: &str) -> Result<()>;
}

/// After adopt or inventory, call TransferLifecycle::cancel_stale_parts in this
/// same transaction. The queue must not observe a new revision with old parts.
pub(crate) trait Inventory {
    async fn instance(&self, host: &str, service: &str, write: bool) -> Result<Instance>;
    async fn instances(&self, host: &str, after: &str) -> Result<Vec<Instance>>;
    async fn targets(
        &self,
        hosts: &[String],
        service: &str,
    ) -> Result<std::collections::HashMap<String, Instance>>;
    async fn adopt(&self, host: &str, service: &str, value: bool) -> Result<()>;
    async fn version(&self, i: &Instance, new: &V) -> Result<()>;
    async fn inventory(&self, key: &str, engines: V, items: &[V]) -> Result<()>;
}

pub(crate) trait FeedCursor {
    async fn current_feeds(
        &self,
        hosts: &[&Host],
    ) -> Result<std::collections::HashMap<String, i64>>;
    async fn advance_feed(&self, hosts: &[&Host], cursor: i64) -> Result<()>;
    async fn advance_archive(&self, hosts: Vec<&String>, until: i64) -> Result<()>;
    async fn transport_state(&self, host: &str, unreachable: bool) -> Result<()>;
}

pub(crate) trait FeedConfig {
    async fn monitor_hosts(&self, after: &str) -> Result<Vec<MonitorHost>>;
    async fn synced(&self, pairs: &[(String, i64)]) -> Result<()>;
}

pub(crate) trait InstanceLocks {
    async fn locked(&self, host: &str, service: &str) -> Result<bool>;
    async fn owns(&self, rid: i64, host: &str, service: &str) -> Result<()>;
    async fn unlock(&self, rid: i64) -> Result<()>;
    async fn lock_instances(&self, rid: i64, service: &str, hosts: Vec<String>) -> Result<()>;
    async fn fence_instances(&self, targets: &[String], service: &str) -> Result<()>;
}

use crate::accounts::AccessClock;
