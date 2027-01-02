use crate::domain::*;

mod domain;
pub(crate) use domain::{Node, NodeIdentity, Server};
mod repository;
pub(crate) trait SaleGroups {
    async fn sale_group(&self, a: &Actor, group: &str) -> Result<bool>;
    async fn sale_groups(&self, a: &Actor) -> Result<Vec<String>>;
}
pub(crate) trait NodeCatalog {
    async fn node(&self, id: i64) -> Result<Node>;
    async fn known_nodes(&self, ids: &[i64]) -> Result<bool>;
    async fn linked_nodes(
        &self,
        hosts: &[String],
        service: &str,
    ) -> Result<std::collections::HashMap<String, Vec<String>>>;
    async fn groups_of_nodes(&self, a: &Actor, after: &str) -> Result<Vec<String>>;
    async fn nodes(&self, a: &Actor, online_after: i64, after: i64, unassigned: bool) -> Result<V>;
    async fn save_node(
        &self,
        id: Option<i64>,
        n: Node,
        secret: Option<String>,
        floor: Option<i64>,
    ) -> Result<i64>;
}

pub(crate) trait Gateway {
    async fn servers(&self, identity: &NodeIdentity, apply: bool) -> Result<Vec<Server>>;
    async fn allowed_users(&self, ids: &[i64]) -> Result<std::collections::HashMap<i64, Vec<V>>>;
    async fn applied(&self, id: i64, applied: Vec<i64>, running: bool, proofs: V) -> Result<()>;
    async fn activate(&self, ids: &[i64]) -> Result<()>;
}

pub(crate) trait Contact {
    async fn contact(&self, servers: &[Server], synced: bool, age: i64) -> Result<()>;
}

pub(crate) trait NodeCredentials {
    async fn machine(&self, digest: String, owner: &str, grp: Option<&str>) -> Result<i64>;
    async fn machines(&self, a: &Actor, after: i64) -> Result<V>;
    async fn owns_machine(
        &self,
        a: &Actor,
        id: i64,
        bind: Option<&str>,
        rotate: bool,
    ) -> Result<()>;
    async fn machine_key(&self, id: i64, digest: String, revoked: bool) -> Result<()>;
    async fn node_key(&self, id: i64, digest: String, revoked: bool) -> Result<()>;
}

pub(crate) struct Endpoint {
    pub region: String,
    pub group_ids: Vec<i64>,
    pub group: String,
    pub name: String,
    pub address: String,
    pub port: i32,
    pub ready: bool,
}
pub(crate) trait DownloadNodes {
    async fn download_nodes(
        &self,
        ids: Vec<i64>,
        groups: Vec<String>,
    ) -> Result<std::collections::BTreeMap<i64, Endpoint>>;
}
