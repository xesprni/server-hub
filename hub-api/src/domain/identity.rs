use super::*;
#[derive(Clone)]
pub struct Actor {
    pub name: String,
    pub role: String,
    pub perms: Vec<String>,
    pub groups: Vec<String>,
    pub menus: Vec<String>,
    pub scope: String,
}
impl Actor {
    pub fn can(&self, p: &str) -> bool {
        self.perms.iter().any(|s| s == "admin" || s == p)
    }
    pub fn require(&self, p: &str) -> Result<()> {
        ensure(self.can(p), DENY)
    }
    pub fn group(&self, g: &str) -> Result<()> {
        ensure(
            self.can("admin") || self.groups.iter().any(|s| s == g),
            DENY,
        )
    }
    pub fn scoped(&self, s: &str) -> Result<()> {
        ensure(self.scope.is_empty() || self.scope == s, DENY)
    }
}

impl Actor {
    pub fn unrestricted(&self) -> bool {
        self.can("admin")
    }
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
