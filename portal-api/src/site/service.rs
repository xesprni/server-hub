use super::repository;
use crate::{domain::*, i18n, repository::Tx, service::Portal};
pub(crate) async fn sender(tx: &Tx) -> Result<String> {
    Ok(repository::load(tx).await?.sender)
}
pub(super) async fn config(api: &Portal, lang: &str) -> Result<V> {
    let tx = api.tx().await?;
    let site = repository::load(&tx).await?;
    tx.commit().await?;
    let (locale, slogan) = i18n::resolve(lang, &site.slogans)?;
    Ok(
        json!({"revision":site.revision,"name":site.name,"logo":site.logo,"slogan":slogan,"prefix":site.prefix,"resolved_locale":locale}),
    )
}
