use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "live_catalog")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub slug: String,
    pub revision: i64,
    pub translations: Json,
    pub scene: String,
    pub position: i32,
    pub featured: bool,
    pub quota_gb: i32,
    pub period_days: i32,
    pub mbps: i32,
    pub devices: i32,
    pub regions: String,
    pub clients: String,
    pub routing: bool,
    pub prices: Json,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
