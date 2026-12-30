use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "resets")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub subscription: i64,
    pub actor: String,
    pub at: i64,
    pub previous: Decimal,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
