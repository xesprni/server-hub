use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "payment_webhook_events")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub channel_id: Uuid,
    pub event_id: String,
    pub digest: String,
    pub lookup: String,
    pub received_at: DateTimeUtc,
    pub outcome: String,
    pub lease_until: Option<DateTimeUtc>,
    pub lease: Option<Uuid>,
    pub attempts: i32,
    pub debit: Option<Json>,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
