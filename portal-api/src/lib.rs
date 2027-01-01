mod account;
mod auth;
mod cart;
mod catalog;
pub mod config;
mod controller;
mod domain;
mod fulfillment;
mod i18n;
mod inbox;
mod orders;
mod payments;
pub use payments::private;
mod repository;
mod service;
mod site;
mod wallet;
use axum::{Router, middleware};
pub async fn migrate(url: &str) -> anyhow::Result<()> {
    let names = [
        cart::tables(),
        inbox::tables(),
        fulfillment::tables(),
        wallet::tables(),
        orders::tables(),
        payments::tables(),
    ]
    .concat();
    repository::migrate(url, names).await
}
pub use service::Portal;
pub fn routes(portal: Portal) -> Router {
    Router::new()
        .route("/ready", axum::routing::get(site::ready))
        .merge(site::routes())
        .merge(catalog::routes())
        .merge(auth::routes())
        .merge(account::routes())
        .merge(cart::routes())
        .merge(inbox::routes())
        .merge(orders::routes())
        .merge(payments::routes())
        .merge(wallet::routes())
        .merge(fulfillment::routes())
        .route_layer(middleware::from_fn_with_state(portal.clone(), auth::guard))
        .layer(axum::extract::DefaultBodyLimit::max(16 * 1024))
        .layer(tower_http::timeout::TimeoutLayer::with_status_code(
            axum::http::StatusCode::REQUEST_TIMEOUT,
            std::time::Duration::from_secs(15),
        ))
        .with_state(portal)
        .layer(middleware::map_response(
            |mut response: axum::response::Response| async move {
                response.headers_mut().insert(
                    "referrer-policy",
                    axum::http::HeaderValue::from_static("no-referrer"),
                );
                response
            },
        ))
}
