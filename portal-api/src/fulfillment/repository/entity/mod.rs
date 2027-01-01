pub(super) mod customer_services;
pub(super) mod fulfillment_jobs;
pub(super) mod suspended_services;
use sea_orm::EntityName;
pub(super) fn names() -> Vec<&'static str> {
    vec![
        customer_services::Entity.table_name(),
        fulfillment_jobs::Entity.table_name(),
        suspended_services::Entity.table_name(),
    ]
}
