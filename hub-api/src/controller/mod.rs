//! HTTP transport: route table and response translation. No persistence dependencies.
mod agent;
pub mod display;
mod download;
mod formats;
mod input;
mod node;
mod output;
pub mod rate;
use crate::{
    domain::*,
    service::{Command, Hub},
};
use axum::{
    Extension, Json, Router,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, patch, post, put},
};
type Params = std::collections::HashMap<String, String>;
#[derive(Clone, Copy)]
struct Op(&'static str);
pub fn routes() -> Router<Hub> {
    let mut router = Router::new();
    for (method, path, op) in [
        ("get", "/display-grants", "displays"),
        ("post", "/display-grants", "grantDisplay"),
        ("post", "/display-grants/revoke-all", "disableDisplays"),
        ("post", "/display-grants/{name}/revoke", "revokeDisplay"),
        ("get", "/me", "me"),
        ("post", "/sessions", "login"),
        ("post", "/logout", "logout"),
        ("get", "/roles", "roles"),
        ("post", "/roles", "role"),
        ("get", "/grants", "grants"),
        ("post", "/grants", "grant"),
        ("get", "/audit-events", "audit"),
        ("post", "/enrollments", "enroll"),
        ("get", "/hosts", "hosts"),
        ("get", "/host-groups", "groups"),
        ("put", "/hosts/{host}/group", "moveHost"),
        ("get", "/hosts/{host}", "host"),
        ("put", "/hosts/{host}/policy", "policy"),
        ("post", "/hosts/{host}/revoke", "revoke"),
        ("get", "/hosts/{host}/instances", "instances"),
        ("post", "/instances/{service}/adoption-preview", "preview"),
        ("post", "/instances/{service}/adoptions", "adopt"),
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
        ("get", "/quota-events", "quotaEvents"),
        ("post", "/upgrades", "newUpgrade"),
        ("get", "/upgrades", "upgrades"),
        ("post", "/monitor-fleet-ticket", "fleetTicket"),
        ("post", "/monitor-ticket", "ticket"),
        ("get", "/monitor-overview", "overview"),
        ("get", "/metrics/trends", "trends"),
        ("get", "/metrics", "metrics"),
        ("get", "/metrics/summary", "summary"),
        ("put", "/monitor-settings", "monitorSettings"),
        ("get", "/notifications", "notifications"),
        ("get", "/incidents", "incidents"),
        ("get", "/usage", "capacity"),
        ("get", "/probe-targets", "probes"),
        ("put", "/probe-targets", "setProbes"),
        ("get", "/channels", "channels"),
        ("put", "/alert-rules", "rules"),
        ("get", "/alert-rules", "ruleList"),
        ("get", "/artifacts", "artifacts"),
        ("post", "/artifacts", "artifact"),
        ("get", "/release-policies", "policies"),
        ("put", "/release-policies", "configure"),
        ("post", "/releases/preview", "plan"),
        ("post", "/releases", "release"),
        ("get", "/releases", "releases"),
        ("get", "/releases/{release_id}", "detail"),
        ("post", "/releases/{release_id}/decisions", "decide"),
        ("post", "/machines", "machine"),
        ("get", "/machines", "machines"),
        ("post", "/machines/{machine_id}/rotate-key", "rotateMachine"),
        ("post", "/machines/{machine_id}/revoke", "revokeMachine"),
        ("post", "/nodes/{node_id}/rotate-key", "rotateNode"),
        ("post", "/nodes/{node_id}/revoke", "revokeNode"),
        ("get", "/nodes", "nodes"),
        ("post", "/nodes", "node"),
        ("patch", "/nodes/{node_id}", "editNode"),
        ("get", "/node-groups", "nodeGroups"),
        ("post", "/nodes/{node_id}/deploy-preview", "nodePlan"),
        ("post", "/nodes/{node_id}/deploy", "nodeDeploy"),
        (
            "post",
            "/subscriptions/{sub_id}/rotate-credential",
            "credential",
        ),
        ("get", "/subscriptions", "subscriptions"),
        ("post", "/subscriptions", "subscription"),
        ("get", "/subscriptions/{sub_id}", "sub"),
        ("patch", "/subscriptions/{sub_id}", "editSub"),
        ("post", "/subscriptions/{sub_id}/rotate-link", "rotate"),
        ("post", "/subscriptions/{sub_id}/reset", "reset"),
        ("get", "/traffic", "traffic"),
        ("get", "/traffic/reports", "reports"),
    ] {
        let r = match method {
            "get" => get(admin),
            "post" => post(admin),
            "patch" => patch(admin),
            _ => put(admin),
        };
        router = router.route(path, r.layer(Extension(Op(op))));
    }
    router
        .route("/ready", get(ready))
        .route("/agent/register", post(agent::register))
        .route("/agent/poll", post(agent::poll))
        .route("/agent/result", post(agent::receipt))
        .route("/subscribe/{token}", get(download::get_config))
        .merge(node::routes())
}

async fn ready(State(hub): State<Hub>) -> Result<Json<V>> {
    hub.ready().await?;
    Ok(Json(json!({"ready":true})))
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let status =
            StatusCode::from_u16(self.0.code() as u16).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let mut body = json!({"error":self.1});
        match self {
            FUTURE_USAGE => body["code"] = json!("future_usage"),
            USAGE_UNBOUND => body["code"] = json!("usage_unbound"),
            EVENT_CONFLICT => body["code"] = json!("event_conflict"),
            INVALID_USAGE => body["code"] = json!("invalid_usage"),
            _ => {}
        }
        (status, Json(body)).into_response()
    }
}
async fn admin(
    State(hub): State<Hub>,
    Extension(Op(op)): Extension<Op>,
    Path(path): Path<Params>,
    Query(query): Query<Params>,
    h: HeaderMap,
    body: Bytes,
) -> Result<Response> {
    let rid = uuid::Uuid::new_v4().to_string();
    let result = async {
        let v = input::request(op, path, query, body)?;
        let target = input::target(op, &v);
        let credential = input::credential(&h).unwrap_or_default();
        let idempotency = h
            .get("idempotency-key")
            .map(|s| s.to_str().map_err(|_| BAD))
            .transpose()?;
        hub.execute(Command {
            operation: op,
            body: &v,
            credential: &credential,
            idempotency,
            request_id: &rid,
            target: &target,
        })
        .await
    }
    .await;
    let mut response = result.map(|v| Json(output::admin(op, v))).into_response();
    response
        .headers_mut()
        .insert("x-request-id", rid.parse().map_err(|_| DOWN)?);
    Ok(response)
}
