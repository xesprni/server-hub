use crate::{domain::*, service::Portal};
use axum::{
    Extension, Json, Router,
    extract::{Query, State},
    routing::get,
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new().route("/services", get(list))
}
async fn list(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Query(v): Query<std::collections::HashMap<String, String>>,
) -> Result<Json<V>> {
    api.shop(c, "services", json!(v), None).await.map(Json)
}
