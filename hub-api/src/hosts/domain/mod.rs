use crate::domain::V;
use serde::Serialize;
/// Never expose credentials in the host projection.
#[derive(Clone, Default, Serialize)]
pub struct Host {
    pub id: String,
    pub grp: String,
    pub expires: Option<i64>,
    pub revoked: bool,
    pub caps: Vec<String>,
    pub policy: Vec<String>,
    pub rev: i64,
    pub os: Option<String>,
    pub arch: Option<String>,
    pub version: Option<String>,
    pub seen: Option<i64>,
    pub engines: V,
    pub rules: V,
    #[serde(skip)]
    pub monitor_rev: i64,
    #[serde(skip)]
    pub generation: i64,
    #[serde(skip)]
    pub monitor_unreachable: bool,
    #[serde(skip)]
    pub incident_cursor: i64,
    pub synced: i64,
    pub registered: bool,
}
#[derive(Clone, Serialize)]
pub struct Instance {
    pub host: String,
    pub id: String,
    pub info: V,
    pub adopted: bool,
    pub rev: i64,
}
pub struct RegisteredAgent<'a> {
    pub enrollment: String,
    pub control: String,
    pub monitor: String,
    pub caps: Vec<String>,
    pub os: &'a str,
    pub arch: &'a str,
    pub version: &'a str,
}
pub struct MonitorHost {
    pub host: Host,
    pub digest: Option<String>,
    pub cursor: Option<i64>,
}

use crate::domain::{Actor, DENY, Result, ensure};
impl Actor {
    pub fn authorize_host(&self, h: &Host, cap: &str) -> Result<()> {
        self.require(cap)?;
        self.group(&h.grp)?;
        if !matches!(cap, "hosts" | "admin" | "adopt" | "rules") {
            ensure(
                !h.revoked && h.caps.iter().any(|s| s == cap) && h.policy.iter().any(|s| s == cap),
                DENY,
            )?;
        }
        Ok(())
    }
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn authorization_is_intersection() {
        let mut a = Actor {
            name: "member".into(),
            role: "reader".into(),
            groups: vec!["lab".into()],
            perms: vec!["deploy".into()],
            menus: vec![],
            scope: "web/dev".into(),
        };
        let mut h = Host {
            grp: "lab".into(),
            policy: vec!["deploy".into()],
            ..Default::default()
        };
        assert_eq!(a.authorize_host(&h, "deploy"), Err(DENY));
        h.caps.push("deploy".into());
        assert!(a.authorize_host(&h, "deploy").is_ok());
        assert_eq!(a.scoped("web/prod"), Err(DENY));
        a.groups.clear();
        assert_eq!(a.authorize_host(&h, "deploy"), Err(DENY));
    }
}
