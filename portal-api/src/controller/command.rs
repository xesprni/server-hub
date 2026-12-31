use crate::domain::*;
use axum::http::HeaderMap;
pub(crate) fn command(headers: &HeaderMap) -> Result<Uuid> {
    let mut keys = headers.get_all("idempotency-key").iter();
    let key = keys
        .next()
        .and_then(|k| k.to_str().ok())
        .and_then(|s| Uuid::parse_str(s).ok())
        .filter(|k| !k.is_nil())
        .ok_or(Error::Invalid)?;
    if keys.next().is_some() {
        return Err(Error::Invalid);
    }
    Ok(key)
}
