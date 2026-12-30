use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel, serde::Serialize)]
#[sea_orm(table_name = "transfer_steps")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub transfer: String,
    #[sea_orm(primary_key, auto_increment = false)]
    pub part: i64,
    pub task: i64,
    pub digest: String,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {
    #[sea_orm(
        belongs_to = "super::tasks::Entity",
        from = "Column::Task",
        to = "super::tasks::Column::Id"
    )]
    Task,
}
impl ActiveModelBehavior for ActiveModel {}
