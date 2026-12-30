use super::V;
use serde::Serialize;
/// These are application records, never database row handles. The public host projection
/// deliberately does not include either credential, the enrollment digest or monitor key.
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
pub struct Task {
    pub id: i64,
    pub host: String,
    pub actor: String,
    pub op: String,
    pub service: String,
    pub args: V,
    pub deadline: i64,
    pub rev: i64,
    pub instance_rev: i64,
    pub release: Option<i64>,
    pub state: String,
    pub result: Option<V>,
    pub evidence: V,
    pub verifies: Option<i64>,
}
pub struct Job<'a> {
    pub host: &'a str,
    pub actor: &'a str,
    pub op: &'a str,
    pub service: &'a str,
    pub args: V,
    pub deadline: i64,
    pub rev: i64,
    pub instance_rev: i64,
    pub release: Option<i64>,
}
pub struct Release {
    pub id: i64,
    pub actor: String,
    pub artifact: i64,
    pub state: String,
    pub cursor: i32,
    pub history: V,
    pub approvals: V,
    pub plan: V,
}
pub struct Policy {
    pub settings: V,
    pub rev: i64,
}
pub struct Asset {
    pub id: i64,
    pub scope: String,
    pub info: V,
}
pub struct Batch {
    pub id: i64,
    pub actor: String,
    pub hosts: Vec<String>,
    pub version: String,
    pub digest: String,
    pub step: i32,
}
pub struct Subscription {
    pub name: String,
    pub enabled: bool,
    pub expires: i64,
    pub quota: i64,
    pub period: i64,
    pub nodes: Vec<i64>,
    pub groups: Vec<String>,
}
pub struct Node {
    pub name: String,
    pub address: String,
    pub port: i32,
    pub group: String,
    pub enabled: bool,
    pub machine: Option<i64>,
    pub host: Option<String>,
    pub service: Option<String>,
    pub routes: V,
}
pub struct NodeIdentity {
    pub secret: String,
    pub machine: Option<i64>,
    pub node: Option<i64>,
}
pub struct Server {
    pub seen: Option<i64>,
    pub synced: i64,
    pub generation: i64,
    pub ready: bool,
    pub group: String,
    pub id: i64,
    pub name: String,
    pub port: i32,
    pub routes: V,
    pub enabled: bool,
}
pub struct SubConfig {
    pub credential: String,
    pub nodes: Vec<V>,
    pub up: i64,
    pub down: i64,
    pub quota: i64,
    pub expires: i64,
}
pub struct Usage {
    pub subscription: i64,
    pub up: i64,
    pub down: i64,
}
#[derive(Serialize)]
pub struct Transfer {
    pub id: String,
    pub actor: String,
    pub host: String,
    pub service: String,
    pub path: String,
    pub mode: String,
    pub rev: i64,
    pub instance_rev: i64,
    pub size: i64,
    pub version: String,
    pub digest: String,
    pub expires: i64,
    pub state: String,
}
pub struct Part {
    pub id: i64,
    pub checksum: String,
    pub state: String,
    pub available: bool,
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
pub struct MonitorHost {
    pub host: Host,
    pub digest: Option<String>,
    pub cursor: Option<i64>,
}
pub struct Mail {
    pub id: String,
    pub event: V,
    pub attempt: i32,
}
