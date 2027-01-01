use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "refunds")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub order_id: Uuid,
    pub amount: i64,
    pub wallet: i64,
    pub external_due: i64,
    pub prior: String,
    pub state: String,
    pub external_id: Option<String>,
    pub lease: Option<Uuid>,
    pub lease_until: Option<DateTimeUtc>,
    pub actor: String,
    pub reason: String,
    pub attempts: i32,
    pub next_at: DateTimeUtc,
    pub dispatched_at: Option<DateTimeUtc>,
    pub deadline: DateTimeUtc,
    pub note: String,
    pub observed: Option<i64>,
    pub finished_at: Option<DateTimeUtc>,
    pub created_at: DateTimeUtc,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
