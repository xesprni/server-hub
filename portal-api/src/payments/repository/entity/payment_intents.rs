use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "payment_intents")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub order_id: Uuid,
    pub channel_id: Uuid,
    pub reference: String,
    pub external_id: Option<String>,
    pub state: String,
    pub asset: Option<String>,
    pub network: Option<String>,
    pub quote: Json,
    pub quote_until: Option<DateTimeUtc>,
    pub attempts: i32,
    pub lease: Option<Uuid>,
    pub lease_until: Option<DateTimeUtc>,
    pub next_at: DateTimeUtc,
    pub note: String,
    pub created_at: DateTimeUtc,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
