use crate::{domain::*, repository::Tx};
pub(crate) async fn check(tx: &Tx, a: &Actor, host: &str, cap: &str) -> Result<Host> {
    a.require(cap)?;
    let h = tx.host(host).await?;
    a.authorize_host(&h, cap)?;
    Ok(h)
}
pub(crate) async fn managed(tx: &Tx, host: &str, service: &str) -> Result<Instance> {
    let i = tx.instance(host, service, false).await?;
    ensure(i.adopted, DENY)?;
    Ok(i)
}
