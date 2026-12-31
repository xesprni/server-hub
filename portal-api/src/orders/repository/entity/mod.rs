pub(super) mod commerce_policy;
pub(super) mod order_items;
pub(super) mod orders;
pub(super) mod shop_events;
pub(super) mod shop_requests;
use sea_orm::EntityName;
pub(super) fn names() -> Vec<&'static str> {
    vec![
        commerce_policy::Entity.table_name(),
        order_items::Entity.table_name(),
        orders::Entity.table_name(),
        shop_events::Entity.table_name(),
        shop_requests::Entity.table_name(),
    ]
}
