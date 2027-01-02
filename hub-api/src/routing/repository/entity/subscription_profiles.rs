use sea_orm::entity::prelude::*;
#[derive(Clone, Debug, PartialEq, DeriveEntityModel)]
#[sea_orm(table_name = "subscription_profiles")]
pub struct Model {
    #[sea_orm(primary_key, auto_increment = false)]
    pub subscription_id: i64,
    pub display_name: String,
    pub remark: String,
    pub customer_id: Option<Uuid>,
    pub node_group_ids: Vec<i64>,
    pub excluded_node_ids: Vec<i64>,
    pub routing_plan_id: Option<i64>,
    pub routing_link_id: Option<i64>,
    pub revision: i64,
    pub order_revision: Option<i64>,
    pub roster_revision: Option<i64>,
    pub deleted: bool,
}
#[derive(Copy, Clone, Debug, EnumIter, DeriveRelation)]
pub enum Relation {}
impl ActiveModelBehavior for ActiveModel {}
