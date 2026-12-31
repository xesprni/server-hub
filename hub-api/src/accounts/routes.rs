use crate::{controller::admin, service::Hub};
use axum::Router;
pub(crate) fn routes() -> Router<Hub> {
    admin::<super::Accounts>(&[
        ("get", "/me", "me"),
        ("post", "/sessions", "login"),
        ("post", "/logout", "logout"),
        ("get", "/roles", "roles"),
        ("post", "/roles", "role"),
        ("get", "/grants", "grants"),
        ("post", "/grants", "grant"),
        ("get", "/audit-events", "audit"),
    ])
}
