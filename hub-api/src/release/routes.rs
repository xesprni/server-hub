use crate::{controller::admin, service::Hub};
use axum::Router;
pub(crate) fn routes() -> Router<Hub> {
    admin::<super::Releases>(&[
        ("get", "/artifacts", "artifacts"),
        ("post", "/artifacts", "artifact"),
        ("get", "/release-policies", "policies"),
        ("put", "/release-policies", "configure"),
        ("post", "/releases/preview", "plan"),
        ("post", "/releases", "release"),
        ("get", "/releases", "releases"),
        ("get", "/releases/{release_id}", "detail"),
        ("post", "/releases/{release_id}/decisions", "decide"),
        ("post", "/nodes/{node_id}/deploy-preview", "nodePlan"),
        ("post", "/nodes/{node_id}/deploy", "nodeDeploy"),
    ])
}
