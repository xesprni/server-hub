use super::{
    domain::{Brand, Product},
    repository as db,
};
use crate::{domain::*, registry::SaleGroups, repository::Tx, routing, service::Command};
use uuid::Uuid;
fn resource(v: &V) -> Result<Uuid> {
    string(v, "resource")?.parse().map_err(|_| BAD)
}
async fn validate(tx: &Tx, a: &Actor, group: &str, plan: Option<i64>) -> Result<Option<i64>> {
    a.group(group)?;
    ensure(tx.sale_group(a, group).await?, BAD)?;
    if let Some(id) = plan {
        Ok(Some(routing::sale_revision(tx, a, group, id).await?))
    } else {
        Ok(None)
    }
}
pub(super) async fn execute(tx: &Tx, a: &Actor, cmd: &Command<'_>) -> Result<V> {
    let op = cmd.operation;
    if super::operations::handles(op) {
        return super::operations::execute(tx, a, cmd).await;
    }
    if let Some(op) = super::finance::operation(op) {
        return super::finance::execute(tx, a, cmd, op).await;
    }
    let v = cmd.body;
    let pii = a.can("commerce.customers.pii");
    match op {
        "commerce.brand.read" => return db::brand(tx).await,
        "commerce.products.read" => {
            return Ok(
                json!({"items":db::list(tx,a).await?,"groups":tx.sale_groups(a).await?,"plans":routing::sale_options(tx,a).await?}),
            );
        }
        "commerce.customers.read" => {
            let cursor = v
                .get("after")
                .map(|_| string(v, "after")?.parse().map_err(|_| BAD))
                .transpose()?;
            return db::customers(tx, pii, cursor).await;
        }
        "commerce.customers.detail" => {
            let mut customer = db::detail(tx, resource(v)?, pii).await?;
            if a.can("commerce.global") && a.can("commerce.wallet.adjust") {
                customer["customer"]["wallet_version"] =
                    db::admin_money(tx, "wallet.version", v.clone(), a, true).await?;
            }
            return Ok(customer);
        }
        _ => {}
    }
    let expected = num(v, "expected")?;
    if op.starts_with("commerce.brand.") {
        db::expect(tx, expected).await?;
        return match op {
            "commerce.brand.write" => {
                let brand: Brand = serde_json::from_value(v["config"].clone()).map_err(|_| BAD)?;
                brand.validate()?;
                db::draft(tx, a, expected, json!(brand)).await
            }
            "commerce.brand.publish" => db::publish(tx, a, expected, resource(v)?, None).await,
            "commerce.brand.rollback" => {
                db::publish(tx, a, expected, resource(v)?, Some(num(v, "revision")?)).await
            }
            _ => Err(MISSING),
        };
    }
    if op == "commerce.products.create" {
        ensure(expected == 0, BAD)?;
        let item: Product = serde_json::from_value(v["product"].clone()).map_err(|_| BAD)?;
        item.validate()?;
        let rev = validate(tx, a, &item.group_code, item.routing_id).await?;
        return db::save(tx, Uuid::new_v4(), item, None, rev).await;
    }
    let id = resource(v)?;
    if op.starts_with("commerce.products.") {
        let old = db::lock(tx, id).await?;
        a.group(&old.group)?;
        ensure(expected == old.revision, CONFLICT)?;
        return match op {
            "commerce.products.write" => {
                if old.listed {
                    a.require("commerce.products.publish")?
                }
                let item: Product =
                    serde_json::from_value(v["product"].clone()).map_err(|_| BAD)?;
                item.validate()?;
                let rev = validate(tx, a, &item.group_code, item.routing_id).await?;
                db::save(tx, id, item, Some(old), rev).await
            }
            "commerce.products.publish" => {
                let listed = v["listed"].as_bool().ok_or(BAD)?;
                if listed {
                    ensure(
                        validate(tx, a, &old.group, old.routing).await? == old.route_revision,
                        CONFLICT,
                    )?;
                }
                db::visibility(tx, id, expected + 1, listed).await
            }
            "commerce.products.delete" => {
                ensure(!old.listed, CONFLICT)?;
                db::remove(tx, id, old.plan).await
            }
            _ => Err(MISSING),
        };
    }
    let status = match op {
        "commerce.customers.restrict" => Some(true),
        "commerce.customers.review" => Some(false),
        "commerce.sessions.revoke" => None,
        _ => return Err(MISSING),
    };
    db::restrict(tx, id, expected, status).await
}
