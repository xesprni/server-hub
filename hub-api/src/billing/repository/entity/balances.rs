use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "balances")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub id: i64,
    pub name: String,
    pub token: String,
    pub credential: String,
    pub enabled: bool,
    pub expires: i64,
    pub quota: i64,
    pub period: i64,
    pub since: i64,
    pub nodes: Vec<i64>,
    pub groups: Vec<String>,
    pub changed: i64,
    pub up: i64,
    pub down: i64,
    pub active: bool,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
