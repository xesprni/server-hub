use crate::domain::*;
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

pub(crate) mod rollout;
