use super::*;
fn validate(h: &HeaderMap, v: &V) -> Result<String> {
    ensure(num(v, "protocol")? == shared::PROTOCOL as i64, BAD)?;
    input::credential(h)
}
pub(super) async fn register(
    State(hub): State<Hub>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Json<V>> {
    let digest = validate(&h, &v)?;
    hub.register(digest, &v).await.map(Json)
}
pub(super) async fn poll(
    State(hub): State<Hub>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Json<V>> {
    hub.poll(&validate(&h, &v)?, &v).await.map(Json)
}
pub(super) async fn receipt(
    State(hub): State<Hub>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Json<V>> {
    let staged = hub.receipt(&validate(&h, &v)?, &v).await?;
    Ok(Json(json!({"ok":true,"activate":staged})))
}
