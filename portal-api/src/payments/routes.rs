use crate::{controller::command, domain::*, service::Portal};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::HeaderMap,
    routing::post,
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new().route("/orders/{id}/resume", post(resume))
}
async fn resume(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Path(id): Path<Uuid>,
    h: HeaderMap,
    Json(v): Json<V>,
) -> Result<Json<V>> {
    let op = if v.get("scenario").is_some() {
        if !api.config.sandbox {
            return Err(Error::Missing);
        }
        "simulate"
    } else {
        "resume"
    };
    api.shop(
        c,
        op,
        json!({"id":id,"scenario":v["scenario"]}),
        Some(command(&h)?),
    )
    .await
    .map(Json)
}
