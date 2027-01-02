mod identity;
pub(crate) mod node_filters;
pub mod rate;
pub use identity::Actor;

pub use serde_json::{Value as V, json};
pub use shared::{hash, id, now};
pub type Result<T> = std::result::Result<T, Error>;
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Failure {
    Invalid,
    Unauthorized,
    Forbidden,
    Missing,
    Conflict,
    Busy,
    Unavailable,
}
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Error(pub Failure, pub &'static str);
pub const BAD: Error = Error(Failure::Invalid, "invalid request");
pub const USAGE_UNBOUND: Error = Error(Failure::Forbidden, "usage binding no longer applies");
pub const FUTURE_USAGE: Error = Error(Failure::Invalid, "usage timestamp ahead of billing clock");
pub const EVENT_CONFLICT: Error = Error(Failure::Conflict, "different usage for existing event");
pub const INVALID_USAGE: Error = Error(Failure::Invalid, "invalid usage entries");
pub const AUTH: Error = Error(Failure::Unauthorized, "invalid credential");
pub const DENY: Error = Error(Failure::Forbidden, "permission denied");
pub const MISSING: Error = Error(Failure::Missing, "not found");
pub const INSUFFICIENT_FUNDS: Error = Error(Failure::Conflict, "insufficient wallet balance");
pub const RETURN_EVIDENCE: Error = Error(Failure::Conflict, "verified bank debit required");
pub const RETURN_CONFLICT: Error = Error(Failure::Conflict, "bank debit mismatch");
pub const REFUND_LIMIT: Error = Error(Failure::Conflict, "refund exceeds remaining amount");
pub const FULL_REFUND: Error = Error(
    Failure::Conflict,
    "unfulfilled orders require a full refund",
);
pub const EXTERNAL_SHARE: Error =
    Error(Failure::Conflict, "channel requires a full external refund");
pub const RENEWAL_CONFLICT: Error = Error(Failure::Conflict, "service term in use");
pub const DUPLICATE_TRANSFER: Error =
    Error(Failure::Conflict, "transfer already claimed or mismatched");
pub const CONFLICT: Error = Error(Failure::Conflict, "state changed, refresh and retry");
pub const DOWN: Error = Error(Failure::Unavailable, "service unavailable");
pub fn conflict(message: &'static str) -> Error {
    Error(Failure::Conflict, message)
}
pub fn ensure(condition: bool, error: Error) -> Result<()> {
    if condition { Ok(()) } else { Err(error) }
}
pub fn string<'a>(v: &'a V, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= 512 && !s.contains(char::is_control))
        .ok_or(BAD)
}
pub fn key<'a>(v: &'a V, k: &str) -> Result<&'a str> {
    string(v, k).and_then(|s| if id(s) { Ok(s) } else { Err(BAD) })
}
pub fn num(v: &V, k: &str) -> Result<i64> {
    v[k].as_i64().filter(|i| *i >= 0).ok_or(BAD)
}
pub fn names(v: &V, k: &str) -> Result<Vec<String>> {
    let l: Vec<String> = serde_json::from_value(v[k].clone()).map_err(|_| BAD)?;
    if l.len() > 100 || !l.iter().all(|s| id(s)) {
        return Err(BAD);
    }
    Ok(l)
}
impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        f.write_str(self.1)
    }
}
impl std::error::Error for Error {}
impl Failure {
    pub fn code(self) -> i32 {
        match self {
            Self::Invalid => 400,
            Self::Unauthorized => 401,
            Self::Forbidden => 403,
            Self::Missing => 404,
            Self::Conflict => 409,
            Self::Busy => 429,
            Self::Unavailable => 503,
        }
    }
}

pub fn after_id(v: &V) -> Result<i64> {
    match v.get("after") {
        None => Ok(0),
        Some(x) => x
            .as_i64()
            .or_else(|| x.as_str()?.parse().ok())
            .filter(|n| *n >= 0)
            .ok_or(BAD),
    }
}

pub fn before(v: &V) -> i64 {
    v["before"].as_i64().unwrap_or(i64::MAX)
}
pub fn after(v: &V) -> &str {
    v["after"].as_str().unwrap_or("")
}

pub struct Audit<'a> {
    pub actor: &'a str,
    pub action: &'a str,
    pub target: &'a str,
    pub result: i32,
    pub request_id: Option<&'a str>,
}
pub struct CommandKey<'a> {
    pub actor: &'a str,
    pub op: &'a str,
    pub key_hash: String,
    pub body_hash: String,
    pub grant_hash: String,
}
