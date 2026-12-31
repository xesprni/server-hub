mod entity;
use super::domain::Offer;
use crate::{domain::*, repository::Tx};
use entity::live_catalog::{Column as C, Entity};
use sea_orm::{ColumnTrait, EntityTrait, QueryFilter, QueryOrder};
pub(super) async fn list(tx: &Tx, query: &Browse, slug: Option<String>) -> Result<Vec<Offer>> {
    let mut q = Entity::find();
    if let Some(slug) = slug {
        q = q.filter(C::Slug.eq(slug))
    }
    if let Some(scene) = &query.scene {
        q = q.filter(C::Scene.eq(scene))
    }
    if let Some(featured) = query.featured {
        q = q.filter(C::Featured.eq(featured))
    }
    Ok(q.order_by_asc(C::Position)
        .order_by_asc(C::Slug)
        .all(tx.connection())
        .await?
        .into_iter()
        .map(|m| Offer {
            slug: m.slug,
            translations: m.translations,
            revision: m.revision,
            scene: m.scene,
            featured: m.featured,
            quota_gb: m.quota_gb,
            period_days: m.period_days,
            devices: m.devices,
            mbps: m.mbps,
            clients: m.clients,
            regions: m.regions,
            routing: m.routing,
            prices: m.prices,
        })
        .collect())
}
