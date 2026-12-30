use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "nodes")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub name: String,
    pub address: String,
    pub port: i32,
    pub grp: String,
    pub enabled: bool,
    pub revoked: bool,
    pub generation: i64,
    pub secret: String,
    pub machine: Option<i64>,
    pub host: Option<String>,
    pub service: Option<String>,
    pub routes: Json,
    pub seen: Option<i64>,
    pub synced: i64,
    pub ready: bool,
    pub release_floor: i64,
    pub applied_ids: Option<Vec<i64>>,
    pub ack_at: Option<i64>,
    pub kernel_running: Option<bool>,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::hosts::Entity",
        from = "Column::Host",
        to = "super::hosts::Column::Id"
    )]
    Host,
}
impl ActiveModelBehavior for ActiveModel {}
