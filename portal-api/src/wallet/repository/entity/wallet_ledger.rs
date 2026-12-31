use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "wallet_ledger")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: i64,
    pub operation: String,
    pub customer_id: Uuid,
    pub order_id: Option<Uuid>,
    pub kind: String,
    pub debit: String,
    pub credit: String,
    pub amount: i64,
    pub available_after: i64,
    pub held_after: i64,
    pub created_at: DateTimeUtc,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
