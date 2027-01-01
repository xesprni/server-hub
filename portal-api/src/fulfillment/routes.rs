use super::service::{self, Access};
use crate::{controller::command, domain::*, service::Portal};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::HeaderMap,
    routing::{get, post},
};
pub(crate) fn routes() -> Router<Portal> {
    Router::new()
        .route("/services", get(list))
        .route("/services/{id}/usage", get(usage))
        .route("/services/{id}/links/reveal", post(reveal))
        .route("/services/{id}/links/rotate", post(rotate))
        .route("/services/{id}/credentials/reset", post(reset))
}
async fn list(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Query(q): Query<std::collections::HashMap<String, String>>,
) -> Result<Json<V>> {
    service::read(&api, &c, None, json!({"offset":q.get("offset")}))
        .await
        .map(Json)
}
async fn usage(
    State(api): State<Portal>,
    Extension(c): Extension<Client>,
    Path(id): Path<Uuid>,
) -> Result<Json<V>> {
    service::read(&api, &c, Some(id), json!({"id":id}))
        .await
        .map(Json)
}
macro_rules! action {
    ($name:ident) => {
        async fn $name(
            State(api): State<Portal>,
            Extension(c): Extension<Client>,
            Path(id): Path<Uuid>,
            h: HeaderMap,
            Json(v): Json<Access>,
        ) -> Result<Json<V>> {
            service::command(&api, &c, id, command(&h)?, stringify!($name), v)
                .await
                .map(Json)
        }
    };
}
action!(reveal);
action!(rotate);
action!(reset);
