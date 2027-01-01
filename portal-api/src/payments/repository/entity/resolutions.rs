use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "resolutions")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub order_id: Uuid,
    pub refund_id: Option<Uuid>,
    pub revision: i64,
    pub action: String,
    pub proposer: String,
    pub evidence: String,
    pub reason: String,
    pub external_id: Option<String>,
    pub observed: Option<i64>,
    pub state: String,
    pub reviewer: Option<String>,
    pub verification: Option<String>,
    pub decision: Option<String>,
    pub decided_at: Option<DateTimeUtc>,
    pub created_at: DateTimeUtc,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
