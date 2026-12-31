use super::domain::Checkout;
use crate::{domain::*, service::Portal};
pub(super) async fn checkout(api: Portal, c: Client, body: V, key: Uuid) -> Result<V> {
    let input: Checkout = serde_json::from_value(body).map_err(|_| Error::Invalid)?;
    input.validate()?;
    api.shop(c, "checkout", json!(input), Some(key)).await
}
