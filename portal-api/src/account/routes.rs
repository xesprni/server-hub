use super::{domain::Preferences, service};
use crate::{domain::*, service::Portal};
use axum::{
    Extension, Json, Router,
    extract::State,
    routing::{get, patch},
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new()
        .route("/me", get(me))
        .route("/me", patch(edit))
        .route("/me/security", get(history))
}
async fn me(
    State(api): State<Portal>,
    Extension(client): Extension<Client>,
) -> Result<Json<Profile>> {
    service::profile(api, client, None).await.map(Json)
}
async fn edit(
    State(api): State<Portal>,
    Extension(client): Extension<Client>,
    Json(p): Json<Preferences>,
) -> Result<Json<Profile>> {
    service::profile(api, client, Some(p)).await.map(Json)
}
async fn history(
    State(api): State<Portal>,
    Extension(client): Extension<Client>,
) -> Result<Json<V>> {
    service::history(api, client).await.map(Json)
}
