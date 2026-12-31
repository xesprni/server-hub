use crate::{controller::command, domain::*, service::Portal};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::{get, patch, post},
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new()
        .route("/cart", get(cart))
        .route("/cart/items", post(add))
        .route("/cart/items/{id}", patch(quantity))
        .route("/cart/items/{id}/remove", post(remove))
        .route("/cart/clear", post(clear))
}
async fn cart(State(api): State<Portal>, Extension(c): Extension<Client>) -> Result<Json<V>> {
    api.shop(c, "cart", json!({}), None).await.map(Json)
}
async fn add(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Json<V>> {
    super::service::update(api, c, "add", v, command(&h)?)
        .await
        .map(Json)
}
async fn quantity(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Path(id): Path<Uuid>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Json<V>> {
    super::service::update(
        api,
        c,
        "quantity",
        json!({"sku_id":id,"quantity":v["quantity"]}),
        command(&h)?,
    )
    .await
    .map(Json)
}
async fn remove(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Path(id): Path<Uuid>,
    h: HeaderMap,
) -> Result<Json<V>> {
    super::service::update(api, c, "remove", json!({"sku_id":id}), command(&h)?)
        .await
        .map(Json)
}
async fn clear(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    h: HeaderMap,
) -> Result<Json<V>> {
    super::service::update(api, c, "clear", json!({}), command(&h)?)
        .await
        .map(Json)
}
