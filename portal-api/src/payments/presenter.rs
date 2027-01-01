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
        .layer(tower_http::timeout::TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            std::time::Duration::from_secs(15),
        ))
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
    if test_notification(&headers) {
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

fn test_notification(headers: &HeaderMap) -> bool {
    headers
        .get_all("x-test-notification")
        .iter()
        .any(|v| v.as_bytes() != b"false")
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reject_even_a_trailing_test_marker() {
        let mut h = HeaderMap::new();
        h.append("x-test-notification", "false".parse().unwrap());
        assert!(!test_notification(&h));
        h.append("X-Test-Notification", "true".parse().unwrap());
        assert!(test_notification(&h));
    }
}
