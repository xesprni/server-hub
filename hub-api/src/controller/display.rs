// A distinct listener. There is no fallback to the admin router or its assets.
use super::*;
use axum::{
    extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade},
    http::{HeaderValue, header},
    middleware,
    response::Html,
};
use std::{env, sync::Arc, time::Duration};
use tokio::time::{sleep, timeout};
type Slots = Arc<tokio::sync::Semaphore>;
pub async fn serve(hub: Hub) -> anyhow::Result<()> {
    let origin = env::var("DISPLAY_ORIGIN")?;
    let url = reqwest::Url::parse(&origin)?;
    anyhow::ensure!(
        url.origin().ascii_serialization() == origin
            && origin != env::var("CONSOLE_ORIGIN")?
            && (url.scheme() == "https"
                || url.scheme() == "http"
                    && matches!(url.host_str(), Some("127.0.0.1" | "[::1]" | "localhost"))),
        "invalid display origin"
    );
    let addr = env::var("DISPLAY_BIND")?.parse::<std::net::SocketAddr>()?;
    anyhow::ensure!(
        addr.ip().is_loopback(),
        "display requires loopback bind and dedicated origin"
    );
    let listener = tokio::net::TcpListener::bind(addr).await?;
    let limit = Arc::new(tokio::sync::Semaphore::new(
        crate::config::setting("DISPLAY_VIEWERS", 16) as usize,
    ));
    let rate = Arc::new(rate::Limiter::default());
    let protect = middleware::from_fn(
        move |req: axum::extract::Request, next: middleware::Next| {
            let origin = origin.clone();
            let rate = rate.clone();
            async move {
                let client = req.headers().get(header::ORIGIN);
                let denied = !rate.admit(&req)
                    || req.uri().query().is_some()
                    || (req.uri().path() == "/stream" && client.is_none())
                    || client.is_some_and(|v| v != origin.as_str());
                let mut res = if denied {
                    DENY.into_response()
                } else {
                    next.run(req).await
                };
                let headers = res.headers_mut();
                const CSP: &str = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; form-action 'none'; base-uri 'none'";
                for (name, value) in [
                    ("cache-control", "private, no-store"),
                    ("referrer-policy", "no-referrer"),
                    ("x-content-type-options", "nosniff"),
                    ("content-security-policy", CSP),
                ] {
                    headers.insert(name, HeaderValue::from_static(value));
                }
                res
            }
        },
    );
    let app = Router::new()
        .route(
            "/",
            get(|| async { Html(include_str!("../../display/index.html")) }),
        )
        .route(
            "/board.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../../display/board.js"),
                )
            }),
        )
        .route(
            "/board.css",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/css")],
                    include_str!("../../display/board.css"),
                )
            }),
        )
        .route(
            "/widget.js",
            get(|| async {
                (
                    [(header::CONTENT_TYPE, "text/javascript")],
                    include_str!("../../display/widget.js"),
                )
            }),
        )
        .route("/status", get(status))
        .route("/stream", get(stream))
        .with_state(hub)
        .layer(Extension(limit))
        .layer(protect);
    tokio::spawn(async move {
        if axum::serve(
            listener,
            app.into_make_service_with_connect_info::<std::net::SocketAddr>(),
        )
        .await
        .is_err()
        {
            eprintln!("display stopped");
        }
    });
    Ok(())
}
async fn status(
    State(hub): State<Hub>,
    Extension(limit): Extension<Slots>,
    headers: HeaderMap,
) -> Result<Json<V>> {
    let digest = input::credential(&headers)?;
    let _permit = limit.try_acquire().map_err(|_| DOWN)?;
    Ok(Json(hub.display(&digest, None).await?.1))
}
async fn stream(
    State(hub): State<Hub>,
    Extension(limit): Extension<Slots>,
    ws: WebSocketUpgrade,
) -> Result<Response> {
    let slot = limit.try_acquire_owned().map_err(|_| DOWN)?;
    Ok(ws
        .max_message_size(256)
        .max_frame_size(256)
        .on_upgrade(move |mut socket| async move {
            let _slot = slot;
            if feed(&hub, &mut socket).await.is_err() {
                let _ = socket
                    .send(Message::Close(Some(CloseFrame {
                        code: 1008,
                        reason: "access ended".into(),
                    })))
                    .await;
            }
        }))
}
async fn feed(hub: &Hub, socket: &mut WebSocket) -> Result<()> {
    let digest = match timeout(Duration::from_secs(5), socket.recv()).await {
        Ok(Some(Ok(Message::Text(s)))) if s.len() >= 32 => hash(s.as_str()),
        _ => return Err(AUTH),
    };
    let mut previous = None;
    loop {
        let (stamp, data) = hub.display(&digest, previous.as_deref()).await?;
        timeout(
            Duration::from_secs(3),
            socket.send(Message::Text(data.to_string().into())),
        )
        .await
        .map_err(|_| DOWN)?
        .map_err(|_| DOWN)?;
        for _ in 0..crate::config::setting("DISPLAY_SECONDS", 60).clamp(4, 120) / 2 {
            tokio::select! {
                _=sleep(Duration::from_secs(2))=>ensure(hub.display_stamp(&digest).await?==stamp,DENY)?,
                _=socket.recv()=>return Err(DENY)
            }
        }
        previous = Some(stamp);
    }
}
