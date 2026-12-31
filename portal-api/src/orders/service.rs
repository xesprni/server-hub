use super::domain::Checkout;
use crate::{domain::*, service::Portal};
pub(super) async fn checkout(api: Portal, c: Client, body: V, key: Uuid) -> Result<V> {
    let input: Checkout = serde_json::from_value(body).map_err(|_| Error::Invalid)?;
    input.validate()?;
    let data = json!(input);
    crate::payments::PaymentProvider::select(data["channel"].as_str().ok_or(Error::Invalid)?)?
        .authorize(&data, api.config.sandbox || api.config.live)?;
    api.shop(c, "checkout", data, Some(key)).await
}
