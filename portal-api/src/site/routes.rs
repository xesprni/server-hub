use crate::{domain::*, service::Portal};
use axum::{
    Json, Router,
    extract::{Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::get,
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new().route("/site-config", get(config))
}
pub(crate) async fn ready(State(api): State<Portal>) -> Result<Json<V>> {
    super::service::config(&api, "en").await?;
    Ok(Json(json!({"ready":true})))
}
async fn config(
    State(api): State<Portal>,
    headers: HeaderMap,
    Query(q): Query<Browse>,
) -> Result<Response> {
    let value = super::service::config(&api, q.lang.as_deref().unwrap_or("en")).await?;
    let etag = format!(
        "\"{}-{}\"",
        value["revision"],
        value["resolved_locale"].as_str().unwrap_or_default()
    );
    let mut res = if headers
        .get("if-none-match")
        .is_some_and(|v| v == etag.as_str())
    {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        Json(value).into_response()
    };
    res.headers_mut()
        .insert("etag", etag.parse().map_err(|_| Error::Unavailable)?);
    Ok(res)
}
