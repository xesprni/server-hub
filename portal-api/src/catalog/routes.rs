use crate::{domain::*, service::Portal};
use axum::{
    Json, Router,
    extract::{Path, Query, State},
    routing::get,
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new()
        .route("/products", get(list))
        .route("/products/{slug}", get(detail))
}
async fn list(State(api): State<Portal>, Query(q): Query<Browse>) -> Result<Json<V>> {
    super::service::find(api, q, None).await.map(Json)
}
async fn detail(
    State(api): State<Portal>,
    Path(slug): Path<String>,
    Query(q): Query<Browse>,
) -> Result<Json<V>> {
    super::service::find(api, q, Some(slug)).await.map(Json)
}
