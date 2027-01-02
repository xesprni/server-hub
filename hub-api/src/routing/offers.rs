use super::*;
// A customer offer must never point at another customer's subscription or
// proxy group. Revalidate source visibility and snapshot the revision here.
pub(crate) async fn sale_revision(tx: &Tx, a: &Actor, group: &str, id: i64) -> Result<i64> {
    tx.serialize("routing:mutations").await?;
    let plan = tx.routing_plan(id, true).await?;
    a.group(&plan.group)?;
    ensure(
        plan.enabled
            && plan.group == group
            && plan.spec.group_subscription.is_none()
            && plan.spec.module_exceptions.is_none()
            && plan.spec.proxy_groups.is_none(),
        BAD,
    )?;
    plans::resolve_sources(tx, a, &plan).await?;
    Ok(plan.revision)
}
pub(crate) async fn sale_options(tx: &Tx, a: &Actor) -> Result<Vec<V>> {
    Ok(tx
        .routing_plans(a)
        .await?
        .into_iter()
        .filter(|p| {
            p.enabled
                && p.spec.group_subscription.is_none()
                && p.spec.proxy_groups.is_none()
                && p.spec.module_exceptions.is_none()
        })
        .map(|p| json!({"id":p.id,"group":p.group,"name":p.name,"revision":p.revision}))
        .collect())
}
