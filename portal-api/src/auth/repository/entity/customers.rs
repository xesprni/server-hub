use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(schema_name = "portal", table_name = "customers")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: Uuid,
    pub email: String,
    pub password_phc: String,
    pub nickname: String,
    pub locale: String,
    pub timezone: String,
    pub verified: bool,
    pub frozen: bool,
    pub revision: i64,
    pub created_at: DateTimeUtc,
    pub seed: Option<Vec<u8>>,
    pub enrolled: bool,
    pub pending_until: Option<DateTimeUtc>,
    pub last_step: i64,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
