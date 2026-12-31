use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "plans")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub product_id: Uuid,
    pub quota_gb: i32,
    pub period_days: i32,
    pub mbps: i32,
    pub devices: i32,
    pub regions: String,
    pub clients: String,
    pub group_code: String,
    pub routing_id: Option<i64>,
    pub routing_revision: Option<i64>,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
