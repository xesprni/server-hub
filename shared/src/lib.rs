use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
pub const PROTOCOL: u32 = 1;
pub const PART: i64 = 128 * 1024;
pub const MAX_FILE: i64 = 32 * 1024 * 1024;
pub fn relative_file(path: &str) -> bool {
    path.len() <= 320 && path.split('/').all(id) && path.split('/').count() <= 12
}
pub fn digest(s: &str) -> bool {
    s.len() == 64 && s.bytes().all(|b| b.is_ascii_hexdigit())
}
pub fn hash(b: impl AsRef<[u8]>) -> String {
    format!("{:x}", Sha256::digest(b))
}
pub fn now() -> i64 {
    std::time::UNIX_EPOCH
        .elapsed()
        .unwrap_or_default()
        .as_secs() as i64
}
pub fn id(s: &str) -> bool {
    (1..=80).contains(&s.len())
        && s.as_bytes()[0].is_ascii_alphanumeric()
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || b"._-".contains(&c))
}
pub fn capability(op: &str) -> Option<&'static str> {
    Some(match op {
        "summary" => "monitor",
        "processes" | "network" => "diagnose",
        "discover" => "discover",
        "logs" => "logs",
        "list" | "read" | "file_meta" | "file_chunk" => "read",
        "write" | "file_stage" | "file_finish" | "verify_write" => "write",
        "start" | "stop" | "restart" | "verify_control" => "control",
        "deploy" | "rollback" | "release_check" => "deploy",
        "upgrade" => "upgrade",
        _ => return None,
    })
}
#[derive(Deserialize, Serialize, Debug, Clone)]
pub struct Task {
    pub id: i64,
    pub protocol: u32,
    pub deadline: i64,
    pub op: String,
    pub service: String,
    pub args: Value,
    pub adopted: bool,
}
impl Task {
    pub fn check(&self, caps: &[String]) -> Result<(), &'static str> {
        if self.protocol != PROTOCOL {
            return Err("protocol");
        }
        if self.deadline <= now() {
            return Err("expired");
        }
        let cap = capability(&self.op).ok_or("unknown action")?;
        if !caps.iter().any(|s| s == cap) {
            return Err("local policy");
        }
        if matches!(cap, "read" | "write" | "control" | "logs" | "deploy")
            && (!id(&self.service) || !self.adopted)
        {
            return Err("unmanaged");
        }
        Ok(())
    }
}
/// Reserved for explicitly installed cloud and out-of-band integrations.
pub trait PowerProvider {
    fn status(&self, resource: &str) -> Result<String, String>;
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn policy() {
        let mut t = Task {
            id: 1,
            protocol: 1,
            deadline: now() + 10,
            op: "write".into(),
            service: "web".into(),
            args: Value::Null,
            adopted: false,
        };
        let c = vec!["write".to_string()];
        assert!(t.check(&c).is_err());
        t.adopted = true;
        assert!(t.check(&[]).is_err());
        assert!(t.check(&c).is_ok());
        t.protocol = 2;
        assert!(t.check(&c).is_err());
        t.deadline = now();
        t.protocol = 1;
        assert!(t.check(&c).is_err());
        assert!(!id("../policy"));
    }
}
