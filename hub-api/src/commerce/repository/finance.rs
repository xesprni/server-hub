use crate::{domain::*, repository::*};
pub(in crate::commerce) async fn admin_money(
    tx: &Tx,
    op: &str,
    args: V,
    a: &Actor,
    global: bool,
) -> Result<V> {
    projection(
        tx.connection(),
        "SELECT portal.shop_admin($1,$2,$3,$4,$5)",
        [
            op.into(),
            args.into(),
            a.name.clone().into(),
            a.groups.clone().into(),
            global.into(),
        ],
    )
    .await?
    .pop()
    .ok_or(DOWN)
}
pub(in crate::commerce) async fn worker(url: &str) -> anyhow::Result<Store> {
    let db = Store::connect(url, 3, "hub_fulfill").await?;
    let valid:bool=db.connection().query_one(statement("SELECT current_user='hub_fulfill' AND NOT has_table_privilege('public.subscriptions','INSERT') AND has_function_privilege('portal.claim_delivery()','EXECUTE')",[])).await?.ok_or_else(||anyhow::anyhow!("invalid worker role"))?.try_get_by_index(0)?;
    anyhow::ensure!(valid, "delivery identity required");
    Ok(db)
}
pub(in crate::commerce) async fn delivery_job(db: &Store) -> Result<Option<V>> {
    let row = db
        .connection()
        .query_one(statement("SELECT portal.claim_delivery()", []))
        .await?
        .ok_or(DOWN)?;
    Ok(row.try_get_by_index(0)?)
}
pub(in crate::commerce) async fn deliver(db: &Store, job: &V, retry: bool) -> Result<bool> {
    let task = if retry {
        "SELECT portal.report_delivery_failure($1,$2)"
    } else {
        "SELECT portal.deliver($1,$2)"
    };
    let ids =
        ["order_id", "lease"].map(|k| job[k].as_str().and_then(|v| v.parse::<uuid::Uuid>().ok()));
    let tx = db.begin().await?;
    let row = tx
        .connection()
        .query_one(statement(
            task,
            [ids[0].ok_or(DOWN)?.into(), ids[1].ok_or(DOWN)?.into()],
        ))
        .await?
        .ok_or(DOWN)?;
    let result = row.try_get_by_index(0)?;
    tx.commit().await?;
    Ok(result)
}

pub(in crate::commerce) async fn unmatched(tx: &Tx, offset: i32) -> Result<V> {
    projection(
        tx.connection(),
        "SELECT portal.unmatched_transfers($1)",
        [offset.into()],
    )
    .await?
    .pop()
    .ok_or(DOWN)
}

pub(in crate::commerce) async fn operate(tx: &Tx, op: &str, v: V, a: &Actor) -> Result<V> {
    projection(
        tx.connection(),
        "SELECT portal.customer_ops($1,$2,$3,$4,$5)",
        [
            op.into(),
            v.into(),
            a.name.clone().into(),
            a.groups.clone().into(),
            a.can("commerce.global").into(),
        ],
    )
    .await?
    .pop()
    .ok_or(DOWN)
}
pub(in crate::commerce) async fn remind(db: &Store) -> Result<i32> {
    let row = db
        .connection()
        .query_one(statement("SELECT portal.remind_services()", []))
        .await?
        .ok_or(DOWN)?;
    Ok(row.try_get_by_index(0)?)
}
