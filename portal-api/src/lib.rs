mod account;
mod auth;
mod catalog;
pub mod config;
mod controller;
mod domain;
mod i18n;
mod repository;
mod service;
mod site;
use axum::{Router, middleware};
pub use repository::migrate;
pub use service::Portal;
pub fn routes(portal: Portal) -> Router {
    Router::new()
        .route("/ready", axum::routing::get(site::ready))
        .merge(site::routes())
        .merge(catalog::routes())
        .merge(auth::routes())
        .merge(account::routes())
        .route_layer(middleware::from_fn_with_state(
            portal.clone(),
            controller::guard,
        ))
        .layer(axum::extract::DefaultBodyLimit::max(16 * 1024))
        .layer(tower_http::timeout::TimeoutLayer::with_status_code(
            axum::http::StatusCode::REQUEST_TIMEOUT,
            std::time::Duration::from_secs(15),
        ))
        .with_state(portal)
}
