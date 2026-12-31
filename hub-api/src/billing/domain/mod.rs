use crate::domain::*;
pub struct Subscription {
    pub name: String,
    pub enabled: bool,
    pub expires: i64,
    pub quota: i64,
    pub period: i64,
    pub nodes: Vec<i64>,
    pub groups: Vec<String>,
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

mod subscription;
