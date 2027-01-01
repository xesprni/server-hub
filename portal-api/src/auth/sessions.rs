use super::repository as db;
use crate::{domain::*, repository::Tx, service::Portal};
pub(crate) async fn current(tx: &Tx, client: &Client, write: bool) -> Result<Profile> {
    Ok(db::authenticate(tx, &client.digest, write, client.passive)
        .await?
        .user
        .profile)
}
pub(crate) async fn save_profile(tx: &Tx, p: &Profile) -> Result<()> {
    db::save(tx, p).await
}
pub(crate) async fn events(tx: &Tx, id: Uuid) -> Result<V> {
    db::events(tx, id).await
}
pub(super) async fn list(api: &Portal, client: Client) -> Result<V> {
    let tx = api.tx().await?;
    let s = db::authenticate(&tx, &client.digest, false, client.passive).await?;
    let value = db::sessions(&tx, s.user.profile.id, s.id).await?;
    tx.commit().await?;
    Ok(value)
}
pub(super) enum Remove {
    Current,
    Others,
    One(Uuid),
}
pub(super) async fn revoke(api: &Portal, client: Client, which: Remove) -> Result<bool> {
    let tx = api.tx().await?;
    let s = db::authenticate(&tx, &client.digest, true, client.passive).await?;
    let id = s.user.profile.id;
    let (log, exit) = match which {
        Remove::Others => {
            db::revoke_all(&tx, id, Some(s.id)).await?;
            ("revoke", false)
        }
        Remove::Current => {
            db::revoke(&tx, id, s.id).await?;
            ("logout", true)
        }
        Remove::One(target) => {
            db::revoke(&tx, id, target).await?;
            ("revoke", target == s.id)
        }
    };
    db::record(&tx, id, log).await?;
    tx.commit().await?;
    Ok(exit)
}
pub(super) async fn profile(api: &Portal, c: &Client) -> Result<Profile> {
    let tx = api.tx().await?;
    let p = current(&tx, c, false).await?;
    tx.commit().await?;
    Ok(p)
}
