mod domain;
mod repository;
mod routes;
mod service;
pub(crate) use routes::routes;
pub(crate) fn tables() -> Vec<&'static str> {
    repository::tables()
}
