use crate::{controller::admin, service::Hub};
use axum::Router;
pub(crate) fn routes() -> Router<Hub> {
    admin::<super::Display>(&[
        ("get", "/display-grants", "displays"),
        ("post", "/display-grants", "grantDisplay"),
        ("post", "/display-grants/revoke-all", "disableDisplays"),
        ("post", "/display-grants/{name}/revoke", "revokeDisplay"),
    ])
}
