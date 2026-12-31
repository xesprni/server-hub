use crate::{controller::admin, service::Hub};
use axum::Router;
pub(crate) fn routes() -> Router<Hub> {
    admin::<super::Probes>(&[
        ("post", "/enrollments", "enroll"),
        ("get", "/hosts", "hosts"),
        ("get", "/host-groups", "groups"),
        ("put", "/hosts/{host}/group", "moveHost"),
        ("get", "/hosts/{host}", "host"),
        ("put", "/hosts/{host}/policy", "policy"),
        ("post", "/hosts/{host}/revoke", "revoke"),
        ("get", "/hosts/{host}/instances", "instances"),
        ("post", "/instances/{service}/adoption-preview", "preview"),
        ("post", "/instances/{service}/adoptions", "adopt"),
    ])
    .route("/agent/register", axum::routing::post(register))
    .route("/agent/poll", axum::routing::post(poll))
    .route("/agent/result", axum::routing::post(receipt))
}
use crate::{controller::input, domain::*};
use axum::{Json, extract::State, http::HeaderMap};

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
