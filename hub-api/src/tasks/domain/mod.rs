use crate::domain::V;
use serde::Serialize;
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
pub struct Batch {
    pub id: i64,
    pub actor: String,
    pub hosts: Vec<String>,
    pub version: String,
    pub digest: String,
    pub step: i32,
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
