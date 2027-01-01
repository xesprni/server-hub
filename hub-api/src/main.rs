use axum::{
    extract::DefaultBodyLimit,
    http::{HeaderValue, Method, StatusCode, header},
    middleware::{self, Next},
    response::IntoResponse,
};
use hub_api::{config::setting, controller, domain, service::Hub};
use std::{env, time::Duration};
use tower_http::{cors::CorsLayer, timeout::TimeoutLayer};
#[tokio::main]
async fn main() -> anyhow::Result<()> {
    #[cfg(not(debug_assertions))]
    anyhow::ensure!(
        env::var("P2_SANDBOX").as_deref() != Ok("1") && env::var_os("PORTAL_MAILBOX").is_none(),
        "local delivery and sandbox forbidden"
    );
    if env::args().nth(1).as_deref() == Some("fulfill") {
        return hub_api::fulfill(&env::var("DATABASE_URL")?).await;
    }
    if env::args().nth(1).as_deref() == Some("health") {
        reqwest::Client::builder()
            .no_proxy()
            .timeout(Duration::from_secs(2))
            .build()?
            .get("http://127.0.0.1:8080/ready")
            .send()
            .await?
            .error_for_status()?;
        return Ok(());
    }
    let bootstrap = if env::args().nth(1).as_deref() == Some("migrate") {
        Some(env::var("BOOTSTRAP_KEY")?)
    } else {
        None
    };
    let migrate = bootstrap.is_some();
    let hub = Hub::connect(
        &env::var("DATABASE_URL")?,
        bootstrap,
        hub_api::monitoring::access_changed,
    )
    .await?;
    if migrate {
        return Ok(());
    }
    let origin: HeaderValue = env::var("CONSOLE_ORIGIN")?.parse()?;
    let url = reqwest::Url::parse(origin.to_str()?)?;
    anyhow::ensure!(
        url.origin().ascii_serialization() == origin.to_str()?
            && (url.scheme() == "https"
                || url.scheme() == "http"
                    && matches!(url.host_str(), Some("127.0.0.1" | "localhost" | "[::1]"))),
        "CONSOLE_ORIGIN must be an HTTPS origin or local loopback"
    );
    let cors = CorsLayer::new()
        .allow_origin(origin.clone())
        .allow_methods([Method::POST, Method::GET, Method::PUT, Method::PATCH])
        .allow_headers([
            header::AUTHORIZATION,
            header::CONTENT_TYPE,
            header::HeaderName::from_static("idempotency-key"),
        ]);
    if hub_api::config::display_enabled() {
        hub_api::display::serve(hub.clone()).await?;
    }
    tokio::spawn(hub.clone().run_background());
    let limit = std::sync::Arc::new(tokio::sync::Semaphore::new(
        setting("MAX_REQUESTS", 96) as usize
    ));
    let rate = std::sync::Arc::new(controller::rate::Limiter::default());
    let app = hub_api::routes()
        .with_state(hub)
        .layer(DefaultBodyLimit::max(512 * 1024))
        .layer(cors)
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            Duration::from_secs(15),
        ))
        .layer(middleware::from_fn(
            move |req: axum::extract::Request, next: Next| {
                let origin = origin.clone();
                let limit = limit.clone();
                let rate = rate.clone();
                async move {
                    if !rate.admit(&req) {
                        return domain::Error(domain::Failure::Busy, "request limit")
                            .into_response();
                    }
                    let subscription =
                        req.method() == Method::GET && req.uri().path().starts_with("/subscribe/");
                    if !subscription
                        && req
                            .headers()
                            .get(header::ORIGIN)
                            .is_some_and(|s| s != origin)
                    {
                        return domain::DENY.into_response();
                    }
                    let Ok(_permit) = limit.try_acquire() else {
                        return domain::DOWN.into_response();
                    };
                    let mut res = next.run(req).await;
                    if res.status() == StatusCode::UNAUTHORIZED {
                        rate.unauthorized()
                    }
                    res.headers_mut()
                        .entry(header::CACHE_CONTROL)
                        .or_insert(HeaderValue::from_static("private, no-store"));
                    res.headers_mut().insert(
                        "x-content-type-options",
                        HeaderValue::from_static("nosniff"),
                    );
                    res
                }
            },
        ))
        .layer(middleware::map_response(
            |mut response: axum::response::Response| async move {
                response.headers_mut().insert(
                    "referrer-policy",
                    axum::http::HeaderValue::from_static("no-referrer"),
                );
                response
            },
        ));
    let listener =
        tokio::net::TcpListener::bind(env::var("BIND").unwrap_or("127.0.0.1:8080".into())).await?;
    println!("Hub ready on {}", listener.local_addr()?);
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
    )
    .await?;
    Ok(())
}
