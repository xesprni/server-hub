use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "routing_sources")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub name: String,
    pub grp: String,
    pub actor: String,
    pub spec: Json,
    pub revision: i64,
    pub draft: bool,
    pub deleted: bool,
    pub enabled: bool,
    pub active: String,
    pub checked: i64,
    pub synced: i64,
    pub hours: i32,
    pub running: i64,
    pub started: i64,
    pub error: String,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
