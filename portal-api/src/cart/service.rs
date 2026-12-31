use crate::{domain::*, service::Portal};
pub(super) async fn update(api: Portal, c: Client, op: &str, arg: V, key: Uuid) -> Result<V> {
    if op != "clear"
        && arg["sku_id"]
            .as_str()
            .and_then(|s| Uuid::parse_str(s).ok())
            .is_none()
    {
        return Err(Error::Invalid);
    }
    api.shop(c, op, arg, Some(key)).await
}
