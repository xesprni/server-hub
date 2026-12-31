//! Task wire format and shared authorization contract.
use crate::{PROTOCOL, id, now};
use serde::{Deserialize, Serialize};
use serde_json::Value;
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
