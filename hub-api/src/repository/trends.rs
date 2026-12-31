use super::*;
use metric_1h::{Column as M, Entity as Hours};
use sea_orm::sea_query::extension::postgres::PgExpr;
impl Tx {
    pub async fn trends(&self, host: &str, generation: i64, from: i64, until: i64) -> Result<V> {
        // Keep the last observed hour per source and time bin for long ranges.
        // No interpolation. Omitted bins remain gaps in the returned axis.
        let step = match ((until - from) as u64).div_ceil(86400) {
            0..=31 => 3600_i64,
            32..=90 => 10800,
            _ => 43200,
        };
        let epoch = Expr::col(M::Data)
            .cast_json_field("generation")
            .cast_as(Alias::new("bigint"));
        let mut q = Hours::find()
            .filter(M::Host.eq(host))
            .filter(M::Hour.gte(from))
            .filter(M::Hour.lt(until))
            .filter(M::Source.not_like("resource-%"))
            .filter(
                Condition::any()
                    .add(Expr::expr(epoch.clone()).eq(generation))
                    .add_option((generation == 0).then(|| Expr::expr(epoch).is_null())),
            );
        if step > 3600 {
            let bins = q
                .clone()
                .select_only()
                .column(M::Source)
                .column_as(M::Hour.max(), "last_hour")
                .group_by(M::Source)
                .group_by(Expr::col(M::Hour).div(step));
            let pair = Expr::tuple([Expr::col(M::Source).into(), Expr::col(M::Hour).into()]);
            q = q.filter(pair.in_subquery(bins.into_query()));
        }
        let rows = q.order_by_asc(M::Hour).all(&self.0).await?;
        let mut out = Vec::with_capacity(rows.len());
        for row in rows {
            let mut detail = row.data["detail"].clone();
            if !detail.is_object() {
                detail = json!({})
            }
            detail["window"] = json!(step);
            out.push(
                json!({"at":row.hour,"source":row.source,"value":row.data["avg"],"detail":detail}),
            );
        }
        Ok(V::Array(out))
    }
}
