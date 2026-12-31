use super::*;
use futures_util::TryStreamExt;
use metric_1h::{Column as M, Entity as Hours};
use sea_orm::sea_query::extension::postgres::PgExpr;
impl Tx {
    pub(in crate::monitoring) async fn trends(
        &self,
        host: &str,
        generation: i64,
        from: i64,
        until: i64,
    ) -> Result<V> {
        // Read every complete UTC hour once, ordered by the compound key.
        // Keep a single bin in memory per stream, even for a full year.
        let first = (from + 3599) / 3600 * 3600;
        let end = until / 3600 * 3600;
        let step = match ((until - from) as u64).div_ceil(86400) {
            0..=31 => 3600_i64,
            32..=90 => 10800,
            _ => 43200,
        };
        let epoch = Expr::col(M::Data)
            .cast_json_field("generation")
            .cast_as(Alias::new("bigint"));
        let q = Hours::find()
            .filter(M::Host.eq(host))
            .filter(M::Hour.gte(first))
            .filter(M::Hour.lt(end))
            .filter(M::Source.not_like("resource-%"))
            .filter(
                Condition::any()
                    .add(Expr::expr(epoch.clone()).eq(generation))
                    .add_option((generation == 0).then(|| Expr::expr(epoch).is_null())),
            );
        let mut rows = q
            .order_by_asc(M::Source)
            .order_by_asc(M::Hour)
            .stream(self.connection())
            .await?;
        let mut out = Vec::new();
        let mut current: Option<(String, i64, V)> = None;
        while let Some(row) = rows.try_next().await? {
            let bin = first + (row.hour - first) / step * step;
            if current
                .as_ref()
                .is_some_and(|(s, t, _)| s != &row.source || *t != bin)
            {
                let Some((s, t, data)) = current.take() else {
                    return Err(DOWN);
                };
                out.push(rollup::point(s, t, data));
            }
            let (_, _, target) = current.get_or_insert_with(|| {
                (row.source.clone(), bin, rollup::empty(step.min(end - bin)))
            });
            rollup::hour(target, &row.data, row.hour, row.source == "host")?;
        }
        if let Some((s, t, data)) = current {
            out.push(rollup::point(s, t, data))
        }
        out.sort_by_key(|p| p["at"].as_i64());
        Ok(V::Array(out))
    }
}
