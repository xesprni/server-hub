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
