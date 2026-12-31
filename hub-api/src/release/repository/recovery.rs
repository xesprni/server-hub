use super::*;
use releases::{Column as R, Entity as Releases};

impl Tx {
    pub(in crate::release) async fn release_plan(&self, id: i64) -> Result<V> {
        Releases::find_by_id(id)
            .select_only()
            .column(R::Plan)
            .into_tuple()
            .one(self.connection())
            .await?
            .ok_or(MISSING)
    }
    pub(in crate::release) async fn executor(&self, id: i64, actor: &str, plan: V) -> Result<()> {
        saved(
            Releases::update_many()
                .filter(R::Id.eq(id))
                .col_expr(R::Actor, Expr::value(actor))
                .col_expr(R::Plan, Expr::value(plan))
                .exec(self.connection())
                .await?
                .rows_affected,
        )
    }
}
