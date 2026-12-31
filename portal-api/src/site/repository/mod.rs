mod entity;
use super::domain::Site;
use crate::{domain::*, repository::Tx};
use sea_orm::EntityTrait;
pub(super) async fn load(tx: &Tx) -> Result<Site> {
    let r = entity::live_site::Entity::find()
        .one(tx.connection())
        .await?
        .ok_or(Error::Unavailable)?;
    Ok(Site {
        revision: r.revision,
        name: r.name,
        logo: r.logo,
        slogans: r.slogans,
        sender: r.sender,
        prefix: r.prefix,
    })
}

pub(super) async fn methods(tx: &Tx, sandbox: bool, live: bool) -> Result<Vec<String>> {
    use entity::live_methods::{Column, Entity};
    use sea_orm::QueryOrder;
    Ok(Entity::find()
        .order_by_asc(Column::Kind)
        .all(tx.connection())
        .await?
        .into_iter()
        .filter(|row| match row.environment.as_str() {
            "internal" => true,
            "live" => live,
            "sandbox" => sandbox,
            _ => false,
        })
        .map(|row| row.kind)
        .collect())
}
