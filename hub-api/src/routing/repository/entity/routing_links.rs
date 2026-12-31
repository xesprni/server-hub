use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "routing_links")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub plan: i64,
    pub owner: String,
    pub name: String,
    pub kind: String,
    pub subscription: Option<i64>,
    pub path: String,
    pub digest: String,
    pub enabled: bool,
    pub expires: i64,
    pub revision: i64,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
