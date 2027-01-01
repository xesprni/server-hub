use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "inbox_items")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub customer_id: Uuid,
    pub event_key: String,
    pub category: String,
    pub template: String,
    pub content: Json,
    pub service_id: Option<Uuid>,
    pub order_id: Option<Uuid>,
    pub notice_id: Option<Uuid>,
    pub notice_version: Option<i64>,
    pub action: String,
    pub read_at: Option<DateTimeUtc>,
    pub created_at: DateTimeUtc,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
