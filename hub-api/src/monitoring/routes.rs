use crate::{controller::admin, service::Hub};
use axum::Router;
pub(crate) fn routes() -> Router<Hub> {
    admin::<super::Monitoring>(&[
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
    ])
}
