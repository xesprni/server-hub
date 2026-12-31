use crate::{controller::admin, service::Hub};
use axum::Router;
pub(crate) fn routes() -> Router<Hub> {
    admin::<super::Tasks>(&[
        ("post", "/hosts/{host}/tasks", "task"),
        ("post", "/hosts/{host}/files", "file"),
        ("get", "/tasks/{task_id}", "result"),
        ("post", "/tasks/{task_id}/inspect", "inspectTask"),
        ("post", "/tasks/{task_id}/fence", "fenceTask"),
        ("post", "/transfers", "transfer"),
        ("get", "/transfers/{transfer}", "transferStatus"),
        ("put", "/transfers/{transfer}/parts/{part}", "putPart"),
        ("post", "/transfers/{transfer}/parts/{part}", "getPart"),
        ("post", "/transfers/{transfer}/complete", "finishTransfer"),
        ("post", "/transfers/{transfer}/cancel", "cancelTransfer"),
        ("post", "/upgrades", "newUpgrade"),
        ("get", "/upgrades", "upgrades"),
    ])
}
