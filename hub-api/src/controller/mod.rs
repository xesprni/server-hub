//! Shared HTTP extraction, request correlation and response translation.
pub(crate) mod input;
mod output;
pub mod rate;
use crate::{
    domain::*,
    service::{Action, Command, Hub},
};
use axum::{
    Extension, Json, Router,
    body::Bytes,
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
    routing::{get, patch, post, put},
};
pub(crate) type Params = std::collections::HashMap<String, String>;
#[derive(Clone, Copy)]
struct Op(&'static str);
pub(crate) fn admin<A: Action>(routes: &[(&str, &str, &'static str)]) -> Router<Hub> {
    let mut router = Router::new();
    for &(method, path, op) in routes {
        let r = match method {
            "get" => get(handle::<A>),
            "post" => post(handle::<A>),
            "patch" => patch(handle::<A>),
            "put" => put(handle::<A>),
            "delete" => axum::routing::delete(handle::<A>),
            _ => unreachable!("unregistered method"),
        };
        router = router.route(path, r.layer(Extension(Op(op))));
    }
    router
}
pub(crate) async fn ready(State(hub): State<Hub>) -> Result<Json<V>> {
    hub.ready().await?;
    Ok(Json(json!({"ready":true})))
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let status =
            StatusCode::from_u16(self.0.code() as u16).unwrap_or(StatusCode::INTERNAL_SERVER_ERROR);
        let mut body = json!({"error":self.1});
        match self {
            INSUFFICIENT_FUNDS => body["code"] = json!("insufficient_funds"),
            RETURN_EVIDENCE => body["code"] = json!("return_evidence"),
            RETURN_CONFLICT => body["code"] = json!("return_conflict"),
            REFUND_LIMIT => body["code"] = json!("refund_limit"),
            FULL_REFUND => body["code"] = json!("full_refund"),
            EXTERNAL_SHARE => body["code"] = json!("external_share"),
            RENEWAL_CONFLICT => body["code"] = json!("renewal_conflict"),
            DUPLICATE_TRANSFER => body["code"] = json!("duplicate_transfer"),
            FUTURE_USAGE => body["code"] = json!("future_usage"),
            USAGE_UNBOUND => body["code"] = json!("usage_unbound"),
            EVENT_CONFLICT => body["code"] = json!("event_conflict"),
            INVALID_USAGE => body["code"] = json!("invalid_usage"),
            _ => {}
        }
        (status, Json(body)).into_response()
    }
}
async fn handle<A: Action>(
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
        A::validate(op, &v)?;
        let target = input::target(op, &v);
        let credential = input::credential(&h).unwrap_or_default();
        let idempotency = h
            .get("idempotency-key")
            .map(|s| s.to_str().map_err(|_| BAD))
            .transpose()?;
        ensure(!credential.is_empty(), AUTH)?;
        A::execute(
            &hub,
            Command {
                operation: op,
                body: &v,
                credential: &credential,
                idempotency,
                request_id: &rid,
                target: &target,
            },
        )
        .await
    }
    .await;
    let mut response = result
        .map(|v| {
            let status = if op == "groupDelete" && v["references"].is_object() {
                StatusCode::CONFLICT
            } else {
                StatusCode::OK
            };
            (status, Json(output::admin(A::issued(op), v)))
        })
        .into_response();
    response
        .headers_mut()
        .insert("x-request-id", rid.parse().map_err(|_| DOWN)?);
    Ok(response)
}
