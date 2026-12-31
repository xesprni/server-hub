mod brand;
mod finance;
pub(super) use finance::*;
mod customers;
mod entity;
mod products;
use super::domain::{Existing, Product};
use crate::{domain::*, repository::*};
pub(super) use brand::*;
pub(super) use customers::*;
pub(super) use products::*;
use uuid::Uuid;
pub(super) async fn audit(
    tx: &Tx,
    a: &Actor,
    op: &str,
    target: &str,
    reason: &str,
    rid: &str,
    details: V,
) -> Result<()> {
    use entity::operations::*;
    Entity::insert(ActiveModel {
        actor: Set(a.name.clone()),
        action: Set(op.into()),
        target: Set(target.into()),
        reason: Set(reason.into()),
        request_id: Set(rid.into()),
        details: Set(details),
        ..Default::default()
    })
    .exec(tx.connection())
    .await?;
    Ok(())
}
