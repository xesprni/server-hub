use crate::{domain::*, i18n, service::Portal};
pub(super) async fn find(api: Portal, q: Browse, slug: Option<String>) -> Result<V> {
    let detail = slug.is_some();
    let tx = api.tx().await?;
    let rows = super::repository::list(&tx, &q, slug).await?;
    tx.commit().await?;
    let mut results = vec![];
    for row in rows {
        if let Some(months) = q.months
            && !row
                .prices
                .as_array()
                .is_some_and(|a| a.iter().any(|price| price["months"] == months))
        {
            continue;
        }
        let (lang, copy) = i18n::resolve(q.lang.as_deref().unwrap_or("en"), &row.translations)?;
        results.push(json!({
            "slug":row.slug, "revision":row.revision, "scene":row.scene,
            "title":copy["title"], "description":copy["description"], "resolved_locale":lang,
            "featured":row.featured, "quota_gb":row.quota_gb, "period_days":row.period_days,
            "devices":row.devices, "mbps":row.mbps, "clients":row.clients,
            "regions":row.regions, "routing":row.routing, "prices":row.prices,
        }));
    }
    if detail {
        results.pop().ok_or(Error::Missing)
    } else {
        Ok(V::Array(results))
    }
}
