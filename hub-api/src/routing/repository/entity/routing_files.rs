use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "routing_files")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub sha: String,
    #[sea_orm(primary_key, auto_increment = false)]
    pub path: String,
    pub search: String,
    pub payload: String,
    pub digest: String,
    pub client: String,
    pub kind: String,
    pub format: String,
    pub reason: String,
    pub entries: i32,
    pub body: String,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
