use crate::{domain::*, service::Portal};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    routing::{get, post},
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new()
        .route("/inbox", get(list))
        .route("/inbox/unread", get(count))
        .route("/inbox/{id}/read", post(mark))
        .route("/inbox/read-all", post(all))
}
async fn count(State(api): State<Portal>, Extension(c): Extension<Client>) -> Result<Json<V>> {
    super::handle(&api, c, "count", json!({})).await.map(Json)
}
async fn list(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Query(q): Query<std::collections::HashMap<String, String>>,
) -> Result<Json<V>> {
    super::handle(&api, c, "list", json!(q)).await.map(Json)
}
async fn mark(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Path(id): Path<Uuid>,
) -> Result<Json<V>> {
    super::handle(&api, c, "read", json!({"id":id}))
        .await
        .map(Json)
}
async fn all(State(api): State<Portal>, Extension(c): Extension<Client>) -> Result<Json<V>> {
    super::handle(&api, c, "all", json!({})).await.map(Json)
}
