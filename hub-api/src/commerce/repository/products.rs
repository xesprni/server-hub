use super::*;
use entity::{plans as l, products as p, skus as s};
use sea_orm::ActiveModelTrait;
use std::collections::HashMap;

pub(in crate::commerce) async fn list(tx: &Tx, a: &Actor) -> Result<Vec<V>> {
    let db = tx.connection();
    let mut plans = l::Entity::find();
    if !a.unrestricted() {
        plans = plans.filter(l::Column::GroupCode.is_in(&a.groups))
    }
    let plans = plans.all(db).await?;
    let mut prices = HashMap::<Uuid, Vec<V>>::new();
    for price in s::Entity::find()
        .filter(s::Column::PlanId.is_in(plans.iter().map(|m| m.id)))
        .order_by_asc(s::Column::Months)
        .all(db)
        .await?
    {
        prices
            .entry(price.plan_id)
            .or_default()
            .push(json!({"months":price.months,"minor":price.minor.to_string()}))
    }
    let mut details: HashMap<_, _> = plans.into_iter().map(|m| (m.product_id, m)).collect();
    let products = p::Entity::find()
        .filter(p::Column::Id.is_in(details.keys().copied()))
        .order_by_asc(p::Column::Position)
        .order_by_asc(p::Column::Slug)
        .all(db)
        .await?;
    let mut result = Vec::new();
    for row in products {
        let plan = details.remove(&row.id).ok_or(DOWN)?;
        result.push(json!({
            "id":row.id, "revision":row.revision, "listed":row.listed,
            "routing_revision":plan.routing_revision,
            "product":{
                "slug":row.slug, "translations":row.translations, "scene":row.scene,
                "position":row.position, "featured":row.featured,
                "quota_gb":plan.quota_gb, "period_days":plan.period_days,
                "mbps":plan.mbps, "devices":plan.devices,
                "regions":plan.regions, "clients":plan.clients,
                "group_code":plan.group_code, "routing_id":plan.routing_id,
                "prices":prices.remove(&plan.id).unwrap_or_default()
            }
        }))
    }
    Ok(result)
}
pub(in crate::commerce) async fn lock(tx: &Tx, id: Uuid) -> Result<Existing> {
    let row = p::Entity::find_by_id(id)
        .lock_exclusive()
        .one(tx.connection())
        .await?
        .ok_or(MISSING)?;
    let plan = l::Entity::find()
        .filter(l::Column::ProductId.eq(id))
        .one(tx.connection())
        .await?
        .ok_or(DOWN)?;
    Ok(Existing {
        group: plan.group_code,
        plan: plan.id,
        revision: row.revision,
        listed: row.listed,
        routing: plan.routing_id,
        route_revision: plan.routing_revision,
    })
}
pub(in crate::commerce) async fn save(
    tx: &Tx,
    id: Uuid,
    item: Product,
    old: Option<Existing>,
    route_revision: Option<i64>,
) -> Result<V> {
    let db = tx.connection();
    let revision = old.as_ref().map_or(1, |m| m.revision + 1);
    let plan = old.as_ref().map_or_else(Uuid::new_v4, |m| m.plan);
    let product = p::ActiveModel {
        id: Set(id),
        translations: Set(item.translations()),
        slug: Set(item.slug),
        revision: Set(revision),
        scene: Set(item.scene),
        position: Set(item.position),
        featured: Set(item.featured),
        listed: Set(old.as_ref().is_some_and(|m| m.listed)),
    };
    let details = l::ActiveModel {
        id: Set(plan),
        product_id: Set(id),
        quota_gb: Set(item.quota_gb),
        period_days: Set(item.period_days),
        mbps: Set(item.mbps),
        devices: Set(item.devices),
        regions: Set(item.regions),
        clients: Set(item.clients),
        group_code: Set(item.group_code),
        routing_id: Set(item.routing_id),
        routing_revision: Set(route_revision),
    };
    if old.is_none() {
        product.insert(db).await?;
        details.insert(db).await?;
    } else {
        product.update(db).await?;
        details.update(db).await?;
    }
    let cycles = item.prices.iter().map(|s| s.months);
    s::Entity::delete_many()
        .filter(s::Column::PlanId.eq(plan))
        .filter(s::Column::Months.is_not_in(cycles))
        .exec(db)
        .await?;
    for price in item.prices {
        s::Entity::insert(s::ActiveModel {
            id: Set(Uuid::new_v4()),
            plan_id: Set(plan),
            months: Set(price.months),
            currency: Set("USD".to_owned()),
            minor: Set(price.cents()?),
        })
        .on_conflict(
            OnConflict::columns([s::Column::PlanId, s::Column::Months])
                .update_column(s::Column::Minor)
                .to_owned(),
        )
        .exec_without_returning(db)
        .await?;
    }
    Ok(json!({"id":id,"revision":revision}))
}
pub(in crate::commerce) async fn visibility(
    tx: &Tx,
    id: Uuid,
    revision: i64,
    listed: bool,
) -> Result<V> {
    p::Entity::update_many()
        .col_expr(p::Column::Listed, Expr::value(listed))
        .col_expr(p::Column::Revision, Expr::value(revision))
        .filter(p::Column::Id.eq(id))
        .exec(tx.connection())
        .await?;
    Ok(json!({"id":id,"revision":revision}))
}
pub(in crate::commerce) async fn remove(tx: &Tx, id: Uuid, plan: Uuid) -> Result<V> {
    let db = tx.connection();
    s::Entity::delete_many()
        .filter(s::Column::PlanId.eq(plan))
        .exec(db)
        .await?;
    l::Entity::delete_by_id(plan).exec(db).await?;
    p::Entity::delete_by_id(id).exec(db).await?;
    Ok(json!({"id":id}))
}

// Price history is internal and immutable. Never copy arbitrary request JSON,
// free-form descriptions or private customer data into the audit payload.
pub(in crate::commerce) async fn price_snapshot(tx: &Tx, a: &Actor, id: Uuid) -> Result<V> {
    let db = tx.connection();
    let Some(row) = p::Entity::find_by_id(id).lock_exclusive().one(db).await? else {
        return Ok(V::Null);
    };
    let plan = l::Entity::find()
        .filter(l::Column::ProductId.eq(id))
        .one(db)
        .await?
        .ok_or(DOWN)?;
    a.group(&plan.group_code)?;
    let prices=s::Entity::find().filter(s::Column::PlanId.eq(plan.id)).order_by_asc(s::Column::Months).all(db).await?
      .into_iter().map(|s|json!({"id":s.id,"months":s.months,"minor":s.minor.to_string(),"currency":s.currency})).collect::<Vec<_>>();
    Ok(json!({
        "revision":row.revision, "slug":row.slug, "listed":row.listed,
        "position":row.position, "featured":row.featured, "prices":prices,
        "quota_gb":plan.quota_gb, "period_days":plan.period_days, "mbps":plan.mbps,
        "devices":plan.devices, "routing_id":plan.routing_id, "routing_revision":plan.routing_revision
    }))
}
