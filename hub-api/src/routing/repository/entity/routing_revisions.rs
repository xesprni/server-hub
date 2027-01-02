use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "routing_revisions")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub plan: i64,
    #[sea_orm(primary_key, auto_increment = false)]
    pub revision: i64,
    pub body: Json,
    pub editor: String,
    pub published_at: DateTimeUtc,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
