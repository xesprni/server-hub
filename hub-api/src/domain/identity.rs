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
}
