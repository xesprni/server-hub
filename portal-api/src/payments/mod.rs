mod domain;
mod policy;
pub(crate) use policy::PaymentProvider;
mod integration;
mod presenter;
mod service;
pub use service::private;
mod repository;
mod routes;
pub(crate) use routes::routes;
pub(crate) fn tables() -> Vec<&'static str> {
    repository::tables()
}
