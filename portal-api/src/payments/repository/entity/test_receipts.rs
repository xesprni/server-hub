use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "test_receipts")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub intent_id: Uuid,
    pub payload: Json,
    pub command: Uuid,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
