pub(super) mod cart_items;
use sea_orm::EntityName;
pub(super) fn names() -> Vec<&'static str> {
    vec![cart_items::Entity.table_name()]
}
