mod repository;
mod routes;
pub(crate) use routes::routes;
pub(crate) fn tables() -> Vec<&'static str> {
    repository::tables()
}
use crate::{domain::*, service::Portal};
async fn handle(api: &Portal, c: Client, op: &str, args: V) -> Result<V> {
    let tx = api.tx().await?;
    let data = repository::call(&tx, &c, op, args).await?;
    tx.commit().await?;
    Ok(data)
}
