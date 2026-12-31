use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "orders")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub customer_id: Uuid,
    pub kind: String,
    pub status: String,
    pub total: i64,
    pub wallet: i64,
    pub external_due: i64,
    pub refunded: i64,
    pub wallet_refunded: i64,
    pub currency: String,
    pub channel_id: Uuid,
    pub brand: Json,
    pub locale: String,
    pub terms: Json,
    pub created_at: DateTimeUtc,
    pub expires_at: DateTimeUtc,
    pub paid_at: Option<DateTimeUtc>,
    pub service_id: Option<Uuid>,
    pub revision: i64,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
