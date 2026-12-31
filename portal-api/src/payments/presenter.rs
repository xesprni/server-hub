use super::service::Hooks;
use crate::domain::*;
use axum::{
    Router,
    body::Bytes,
    extract::{DefaultBodyLimit, Path, State},
    http::{HeaderMap, StatusCode},
    routing::post,
};
pub(super) fn listener(hooks: Hooks) -> Router {
    Router::new()
        .route("/webhooks/{channel}", post(receive))
        .layer(DefaultBodyLimit::max(256 * 1024))
        .with_state(hooks)
}
async fn receive(
    State(hooks): State<Hooks>,
    Path(id): Path<Uuid>,
    headers: HeaderMap,
    raw: Bytes,
) -> Result<StatusCode> {
    let get = |k: &str| headers.get(k).and_then(|v| v.to_str().ok()).unwrap_or("");
    if headers.contains_key("x-test-notification") && get("x-test-notification") != "false" {
        return Err(Error::Denied);
    }
    hooks
        .receive(
            id,
            &raw,
            get("stripe-signature"),
            get("x-signature-sha256"),
            get("x-delivery-id"),
        )
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

pub(super) async fn serve(bind: std::net::SocketAddr, app: Router) -> anyhow::Result<()> {
    axum::serve(tokio::net::TcpListener::bind(bind).await?, app).await?;
    Ok(())
}
