mod accounts;
mod background;
mod billing;
pub mod config;
pub mod controller;
pub mod display;
pub mod domain;
mod integration;
pub mod monitoring;
mod nodes;
mod probes;
mod release;
mod repository;
pub mod service;
mod tasks;
pub fn routes() -> axum::Router<service::Hub> {
    axum::Router::new()
        .route("/ready", axum::routing::get(controller::ready))
        .merge(display::routes())
        .merge(accounts::routes())
        .merge(probes::routes())
        .merge(tasks::routes())
        .merge(monitoring::routes())
        .merge(release::routes())
        .merge(nodes::routes())
        .merge(billing::routes())
}
mod hosts;
