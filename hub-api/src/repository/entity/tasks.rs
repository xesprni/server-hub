use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "tasks")]
pub struct Model {
    #[sea_orm(primary_key)]
    pub id: i64,
    pub host: String,
    pub actor: String,
    pub op: String,
    pub service: String,
    pub args: Json,
    pub deadline: i64,
    pub rev: i64,
    pub instance_rev: i64,
    pub release: Option<i64>,
    pub state: String,
    pub result: Option<Json>,
    pub evidence: Json,
    pub verifies: Option<i64>,
    pub created: i64,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
