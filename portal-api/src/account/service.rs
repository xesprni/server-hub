use super::domain::Preferences;
use crate::{auth, domain::*, i18n, service::Portal};
pub(super) async fn profile(api: Portal, c: Client, edit: Option<Preferences>) -> Result<Profile> {
    let tx = api.tx().await?;
    let mut p = auth::current(&tx, &c, edit.is_some()).await?;
    if let Some(v) = edit {
        if p.revision != v.revision {
            return Err(Error::Conflict);
        }
        if !i18n::supported(&v.locale)
            || v.timezone.parse::<chrono_tz::Tz>().is_err()
            || v.nickname.chars().count() > 50
            || v.nickname.chars().any(char::is_control)
        {
            return Err(Error::Invalid);
        }
        p.nickname = v.nickname.trim().to_owned();
        p.timezone = v.timezone;
        p.locale = v.locale;
        auth::save_profile(&tx, &p).await?;
        p.revision += 1;
    }
    tx.commit().await?;
    Ok(p)
}
pub(super) async fn history(api: Portal, c: Client) -> Result<V> {
    let tx = api.tx().await?;
    let p = auth::current(&tx, &c, false).await?;
    let result = auth::events(&tx, p.id).await?;
    tx.commit().await?;
    Ok(result)
}
