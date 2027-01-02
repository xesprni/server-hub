use crate::{controller::admin, service::Hub};
use axum::Router;
pub(crate) fn routes() -> Router<Hub> {
    admin::<super::Routing>(&[
        ("post", "/routing/import", "routingImport"),
        ("get", "/routing/definitions", "routingDefinitions"),
        ("get", "/routing/sources", "sources"),
        ("post", "/routing/sources", "sourceCreate"),
        ("post", "/routing/sources/validate", "sourceValidate"),
        (
            "get",
            "/routing/validation/{validation_id}",
            "sourceValidation",
        ),
        ("patch", "/routing/sources/{source_id}", "sourceEdit"),
        ("post", "/routing/sources/{source_id}/sync", "sourceSync"),
        (
            "post",
            "/routing/sources/{source_id}/impact",
            "sourceImpact",
        ),
        (
            "post",
            "/routing/sources/{source_id}/delete",
            "sourceDelete",
        ),
        (
            "post",
            "/routing/sources/{source_id}/rollback",
            "sourceRollback",
        ),
        (
            "get",
            "/routing/sources/{source_id}/history",
            "sourceHistory",
        ),
        ("get", "/routing/sources/{source_id}/diff", "sourceDiff"),
        ("get", "/routing/catalog", "routingCatalog"),
        ("get", "/routing/files", "routingFiles"),
        ("get", "/routing/plans", "routingPlans"),
        ("post", "/routing/plans", "routingCreate"),
        ("patch", "/routing/plans/{plan_id}", "routingEdit"),
        ("post", "/routing/plans/{plan_id}/delete", "routingDelete"),
        ("post", "/routing/preview", "routingPreview"),
        ("get", "/routing/eligible", "routingEligible"),
        ("get", "/routing/links", "routingLinks"),
        ("post", "/routing/links", "routingIssue"),
        ("patch", "/routing/links/{link_id}", "routingToggle"),
        ("post", "/routing/links/{link_id}/rotate", "routingRotate"),
    ])
    .route("/routing/download/{token}", get(download))
    .route(
        "/routing/providers/{link_id}/{resource}/{signature}",
        get(provider),
    )
}

use super::service::Document;
use crate::domain::{Failure, MISSING, Result, hash};
use axum::{
    extract::{Path, State},
    http::header,
    response::{IntoResponse, Response},
    routing::get,
};

fn response(doc: Document) -> Response {
    let (mime, file) = match doc.format.as_str() {
        "yaml" | "classical" | "domain" => (
            "application/yaml; charset=utf-8",
            "inline; filename=routing.yaml",
        ),
        "conf" => ("text/plain; charset=utf-8", "inline; filename=routing.conf"),
        "module" => (
            "text/plain; charset=utf-8",
            "inline; filename=Ad-Blocking.sgmodule",
        ),
        _ => ("text/plain; charset=utf-8", "inline; filename=routing.list"),
    };
    let tag = format!("\"{}\"", hash(&doc.body));
    (
        [
            (header::ETAG, tag.as_str()),
            (header::CONTENT_TYPE, mime),
            (header::CONTENT_DISPOSITION, file),
            (header::REFERRER_POLICY, "no-referrer"),
            (header::CACHE_CONTROL, "private, no-store"),
        ],
        doc.body,
    )
        .into_response()
}
fn delivery(result: Result<Document>) -> Response {
    match result {
        Ok(doc) => response(doc),
        Err(e) if matches!(e.0, Failure::Busy | Failure::Unavailable) => (
            axum::http::StatusCode::SERVICE_UNAVAILABLE,
            [
                (header::RETRY_AFTER, "1"),
                (header::CACHE_CONTROL, "private, no-store"),
            ],
        )
            .into_response(),
        Err(_) => MISSING.into_response(),
    }
}
async fn download(State(hub): State<Hub>, Path(token): Path<String>) -> Response {
    if !shared::digest(&token) {
        return MISSING.into_response();
    }
    delivery(hub.routing_download(&hash(token)).await)
}
async fn provider(
    State(hub): State<Hub>,
    Path((id, resource, signature)): Path<(i64, String, String)>,
) -> Response {
    delivery(hub.routing_provider(id, &resource, &signature).await)
}
