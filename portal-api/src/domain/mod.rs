pub(crate) mod proxy;
use serde::{Deserialize, Serialize};
pub(crate) use serde_json::{Value as V, json};
pub(crate) use uuid::Uuid;
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Error {
    Unavailable,
    Invalid,
    Missing,
    Denied,
    Login,
    Funds,
    Factor,
    Expired,
    Rate,
    Conflict,
    Password,
    Unauthorized,
}
pub(crate) type Result<T> = std::result::Result<T, Error>;

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct Browse {
    pub lang: Option<String>,
    pub scene: Option<String>,
    pub months: Option<i32>,
    pub featured: Option<bool>,
}
#[derive(Serialize)]
pub(crate) struct Profile {
    pub id: Uuid,
    pub email: String,
    pub nickname: String,
    pub locale: String,
    pub timezone: String,
    pub enrolled: bool,
    pub revision: i64,
}
#[derive(Clone)]
pub(crate) struct Client {
    pub passive: bool,
    pub digest: Vec<u8>,
    pub proof: Vec<u8>,
    pub source: String,
    pub device: String,
}
