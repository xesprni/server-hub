use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "hosts")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: String,
    pub grp: String,
    pub enrollment: Option<String>,
    pub expires: Option<i64>,
    pub secret: Option<String>,
    pub monitor: Option<String>,
    pub revoked: bool,
    pub caps: Vec<String>,
    pub policy: Vec<String>,
    pub rev: i64,
    pub os: Option<String>,
    pub arch: Option<String>,
    pub version: Option<String>,
    pub seen: Option<i64>,
    pub engines: Json,
    pub rules: Json,
    pub monitor_rev: i64,
    pub generation: i64,
    pub monitor_unreachable: bool,
    pub incident_cursor: i64,
    pub synced: i64,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
