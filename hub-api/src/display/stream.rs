// A distinct listener. There is no fallback to the admin router or its assets.
use crate::{controller::input, domain::*, service::Hub};
use axum::{
    Extension, Json, Router,
    extract::State,
    http::HeaderMap,
    response::{IntoResponse, Response},
    routing::get,
};
use axum::{
    extract::ws::{CloseFrame, Message, WebSocket, WebSocketUpgrade},
    http::{HeaderValue, header},
    middleware,
    response::Html,
};
use futures_util::SinkExt;
use std::{
    collections::HashMap,
    sync::{Mutex, Weak},
};
use std::{env, sync::Arc, time::Duration};
use tokio::{
    sync::watch,
    time::{Instant, MissedTickBehavior, interval_at, sleep, timeout},
};
type Lease = watch::Receiver<Option<String>>;
type Checks = Arc<Mutex<HashMap<String, Weak<Lease>>>>;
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
    let rate = Arc::new(crate::controller::rate::Limiter::default());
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
        .layer(Extension(Checks::default()))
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
    Extension(checks): Extension<Checks>,
    ws: WebSocketUpgrade,
) -> Result<Response> {
    let slot = limit.try_acquire_owned().map_err(|_| DOWN)?;
    Ok(ws
        .max_message_size(256)
        .max_frame_size(256)
        .on_upgrade(move |mut socket| async move {
            let _slot = slot;
            if feed(&hub, &mut socket, &checks).await.is_err() {
                let _ = socket
                    .send(Message::Close(Some(CloseFrame {
                        code: 1008,
                        reason: "access ended".into(),
                    })))
                    .await;
            }
        }))
}
// Only periodic invalidation checks are shared. Each send still rechecks
// the scope independently, both before and after reading the worker.
fn subscribe(hub: &Hub, checks: &Checks, digest: &str) -> Result<Arc<Lease>> {
    let mut entries = checks.lock().map_err(|_| DOWN)?;
    entries.retain(|_, v| v.strong_count() > 0);
    if let Some(lease) = entries.get(digest).and_then(Weak::upgrade) {
        return Ok(lease);
    }
    let (tx, rx) = watch::channel(None);
    let lease = Arc::new(rx);
    entries.insert(digest.to_owned(), Arc::downgrade(&lease));
    let hub = hub.clone();
    let digest = digest.to_owned();
    tokio::spawn(async move {
        let period = Duration::from_secs(2);
        let mut tick = interval_at(Instant::now() + period, period);
        tick.set_missed_tick_behavior(MissedTickBehavior::Skip);
        loop {
            tokio::select! {
                _=tx.closed()=>break,
                _=tick.tick()=> {
                    let Ok(Ok(stamp))=timeout(period,hub.display_stamp(&digest)).await else{break};
                    if tx.send(Some(stamp)).is_err(){break}
                }
            }
        }
    });
    Ok(lease)
}

async fn input_frame(socket: &mut WebSocket) -> Result<Option<Message>> {
    loop {
        match socket.recv().await {
            Some(Ok(Message::Ping(_))) => socket.flush().await.map_err(|_| DOWN)?,
            Some(Ok(Message::Pong(_))) => {}
            Some(Ok(Message::Close(_))) => {
                let _ = socket.flush().await;
                return Ok(None);
            }
            None | Some(Err(_)) => return Ok(None),
            Some(Ok(data)) => return Ok(Some(data)),
        }
    }
}
async fn feed(hub: &Hub, socket: &mut WebSocket, checks: &Checks) -> Result<()> {
    let digest = match timeout(Duration::from_secs(5), input_frame(socket)).await {
        Ok(Ok(Some(Message::Text(s)))) if s.len() >= 32 => hash(s.as_str()),
        Ok(Ok(None)) => return Ok(()),
        _ => return Err(AUTH),
    };
    let (stamp, mut data) = hub.display(&digest, None).await?;
    let lease = subscribe(hub, checks, &digest)?;
    let mut changes = (*lease).clone();
    let period =
        Duration::from_secs(crate::config::setting("DISPLAY_SECONDS", 60).clamp(4, 120) as u64);
    loop {
        timeout(
            Duration::from_secs(3),
            socket.send(Message::Text(data.to_string().into())),
        )
        .await
        .map_err(|_| DOWN)?
        .map_err(|_| DOWN)?;
        let next = sleep(period);
        tokio::pin!(next);
        loop {
            tokio::select! {
                biased;
                changed=changes.changed()=>{
                    changed.map_err(|_| DENY)?;
                    ensure(changes.borrow_and_update().as_ref()==Some(&stamp),DENY)?;
                }
                _=&mut next=>break,
                frame=input_frame(socket)=>return ensure(frame?.is_none(),DENY),
            }
        }
        data = hub.display(&digest, Some(&stamp)).await?.1;
    }
}
