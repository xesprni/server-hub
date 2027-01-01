mod accounts;
mod background;
mod billing;
mod commerce;
pub use commerce::fulfill;
pub mod config;
pub mod controller;
pub mod display;
pub mod domain;
mod hosts;
pub mod monitoring;
mod nodes;
mod probes;
mod registry;
mod release;
mod repository;
pub use repository::migrate;
mod routing;
pub mod service;
mod tasks;
pub fn routes() -> axum::Router<service::Hub> {
    axum::Router::new()
        .merge(routing::routes())
        .route("/ready", axum::routing::get(controller::ready))
        .merge(display::routes())
        .merge(accounts::routes())
        .merge(probes::routes())
        .merge(tasks::routes())
        .merge(monitoring::routes())
        .merge(release::routes())
        .merge(nodes::routes())
        .merge(billing::routes())
        .merge(commerce::routes())
}
