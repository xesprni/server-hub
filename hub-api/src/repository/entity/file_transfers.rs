use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "file_transfers")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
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
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
