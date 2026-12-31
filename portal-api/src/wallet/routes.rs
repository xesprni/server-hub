use crate::{domain::*, service::Portal};
use axum::{
    Extension, Json, Router,
    extract::{Query, State},
    routing::get,
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new()
        .route("/wallet", get(summary))
        .route("/wallet/ledger", get(ledger))
}
async fn summary(State(api): State<Portal>, Extension(c): Extension<Client>) -> Result<Json<V>> {
    api.shop(c, "wallet", json!({}), None).await.map(Json)
}
async fn ledger(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Query(v): Query<std::collections::HashMap<String, String>>,
) -> Result<Json<V>> {
    api.shop(c, "ledger", json!(v), None).await.map(Json)
}
