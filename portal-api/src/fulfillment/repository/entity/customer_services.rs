use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "customer_services")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub customer_id: Uuid,
    pub line_id: Uuid,
    pub unit: i32,
    pub subscription_id: i64,
    pub routing_link: Option<i64>,
    pub product_id: Uuid,
    pub snapshot: Json,
    pub expires_at: DateTimeUtc,
    pub active: bool,
    pub revision: i64,
    pub access_version: i64,
    pub issuance: Option<Uuid>,
    pub paused: bool,
    pub remind_at: DateTimeUtc,
    pub reset_at: Option<DateTimeUtc>,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
