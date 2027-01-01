use crate::{controller::admin, service::Hub};
use axum::Router;
pub(crate) fn routes() -> Router<Hub> {
    admin::<super::Billing>(&[
        ("get", "/quota-events", "quotaEvents"),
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
    ])
    .route("/subscribe/{token}", axum::routing::get(get_config))
}
use super::formats;
use crate::{controller::Params, domain::*};
use axum::{
    extract::{Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};

pub(super) async fn get_config(
    State(hub): State<Hub>,
    Path(secret): Path<String>,
    Query(q): Query<Params>,
    h: HeaderMap,
) -> Result<Response> {
    let record = hub
        .download(hash(secret), q.get("group").map(String::as_str))
        .await?;
    let ua = h
        .get("user-agent")
        .and_then(|s| s.to_str().ok())
        .unwrap_or("");
    let fmt = q
        .get("format")
        .map(|s| s.to_lowercase())
        .unwrap_or_else(|| formats::detect(ua).into());
    let fmt = match (fmt.as_str(), q.get("encoding").map(String::as_str)) {
        ("quantumultx", Some("base64")) => "quantumultx64",
        ("quantumultx", Some("plain")) => "quantumultx",
        ("quantumultx64", _) => return Err(BAD),
        (fmt, None) => fmt,
        _ => return Err(BAD),
    };
    let rendered = formats::render(
        fmt,
        &record.nodes,
        &record.credential,
        record.up.saturating_add(record.down),
        record.quota,
    )?;
    let meta = format!(
        "upload={}; download={}; total={}; expire={}",
        record.up, record.down, record.quota, record.expires
    );
    let tag = format!("\"{}\"", hash(format!("{meta}\n{rendered}")));
    let same = h
        .get("if-none-match")
        .and_then(|s| s.to_str().ok())
        .is_some_and(|s| {
            s.split(',')
                .map(str::trim)
                .any(|s| s == "*" || s.trim_start_matches("W/") == tag)
        });
    Ok((
        if same {
            StatusCode::NOT_MODIFIED
        } else {
            StatusCode::OK
        },
        [
            ("subscription-userinfo", meta),
            ("etag", tag),
            ("vary", "User-Agent".to_owned()),
            (
                "cache-control",
                "private, no-cache, no-store, must-revalidate".to_owned(),
            ),
        ],
        if same { String::new() } else { rendered },
    )
        .into_response())
}
