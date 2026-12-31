use super::*;
pub(crate) fn host_column() -> sea_orm::sea_query::Expr {
    Expr::col((hosts::Entity, hosts::Column::Id))
}
pub(crate) fn visible_ids(a: &Actor) -> sea_orm::sea_query::SelectStatement {
    hosts::Entity::find()
        .select_only()
        .column(hosts::Column::Id)
        .filter(hosts::Column::Grp.is_in(&a.groups))
        .into_query()
}
pub(crate) fn current_binding(host: &str, service: SimpleExpr, rev: SimpleExpr) -> SimpleExpr {
    use instances::{Column as I, Entity as Items};
    let matching = Items::find()
        .select_only()
        .column(I::Id)
        .filter(I::Host.eq(host))
        .filter(Expr::col((Items, I::Id)).eq(service))
        .filter(Expr::col((Items, I::Rev)).eq(rev))
        .filter(I::Adopted.eq(true));
    Expr::exists(matching.into_query())
}
/// Scope filtering happens in the SELECT, before pagination.
pub(crate) fn permitted_targets(a: &Actor, member: SimpleExpr) -> SimpleExpr {
    let excluded = hosts::Entity::find()
        .select_only()
        .column(hosts::Column::Id)
        .filter(member)
        .filter(hosts::Column::Grp.is_not_in(&a.groups));
    Expr::exists(excluded.into_query()).not()
}
