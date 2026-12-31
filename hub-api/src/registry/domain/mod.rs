use crate::domain::V;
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
