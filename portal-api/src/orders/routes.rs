use crate::{controller::command, domain::*, service::Portal};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, post},
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new()
        .route("/orders", get(list))
        .route("/orders", post(checkout))
        .route("/orders/{id}", get(detail))
        .route("/orders/{id}/cancel", post(cancel))
}
async fn list(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Query(v): Query<std::collections::HashMap<String, String>>,
) -> Result<Json<V>> {
    api.shop(c, "orders", json!(v), None).await.map(Json)
}
async fn detail(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Path(id): Path<Uuid>,
) -> Result<Json<V>> {
    api.shop(c, "order", json!({"id":id}), None).await.map(Json)
}
async fn checkout(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Json<V>> {
    super::service::checkout(api, c, v, command(&h)?)
        .await
        .map(Json)
}
async fn cancel(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Path(id): Path<Uuid>,
    h: HeaderMap,
) -> Result<Json<V>> {
    api.shop(c, "cancel", json!({"id":id}), Some(command(&h)?))
        .await
        .map(Json)
}
