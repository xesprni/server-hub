use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "routing_plans")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub grp: String,
    pub name: String,
    pub enabled: bool,
    pub revision: i64,
    pub spec: Json,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
