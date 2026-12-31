use crate::{auth, domain::*, i18n, service::Portal};
use axum::{
    Json,
    extract::{ConnectInfo, Request, State},
    http::{HeaderMap, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
};
use chrono::Utc;
use data_encoding::HEXLOWER;
use std::net::SocketAddr;
use subtle::ConstantTimeEq;
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let (code, status) = i18n::code(self);
        let mut r = (
            StatusCode::from_u16(status).unwrap(),
            Json(json!({"code":code,"params":{},"request_id":Uuid::new_v4()})),
        )
            .into_response();
        if self == Error::Rate {
            r.headers_mut().insert("retry-after", "60".parse().unwrap());
        }
        r
    }
}
pub(crate) fn value(h: &HeaderMap, k: &str) -> String {
    h.get(k)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned()
}
fn cookie(h: &HeaderMap, k: &str) -> String {
    value(h, "cookie")
        .split(';')
        .filter_map(|s| s.trim().split_once('='))
        .find(|(n, _)| *n == k)
        .map(|(_, v)| v.to_owned())
        .unwrap_or_default()
}
fn session_name(api: &Portal) -> &'static str {
    if api.config.origin.starts_with("https:") {
        "__Host-portal"
    } else {
        "local_portal"
    }
}
pub(crate) fn set_session(api: &Portal, r: &mut Response, token: &str) -> Result<()> {
    let flags = if api.config.origin.starts_with("https:") {
        "Secure; Path=/"
    } else {
        "Path=/api/"
    };
    let age = if token.is_empty() { 0 } else { 604800 };
    let cookie = format!(
        "{}={token}; HttpOnly; SameSite=Lax; {flags}; Max-Age={age}",
        session_name(api)
    );
    r.headers_mut().append(
        "set-cookie",
        cookie.parse().map_err(|_| Error::Unavailable)?,
    );
    Ok(())
}
fn csrf(api: &Portal, client: &Client, nonce: &str) -> String {
    let bound = format!("{}:{nonce}", HEXLOWER.encode(&client.digest));
    let mac = auth::signature(&api.config.key, "csrf", &bound);
    format!("{nonce}.{}", HEXLOWER.encode(&mac))
}
pub(crate) fn challenge(api: &Portal, client: &Client, r: &mut Response) -> Result<()> {
    let nonce = format!(
        "{}-{}",
        Utc::now().timestamp(),
        HEXLOWER.encode(&auth::random::<16>()?)
    );
    let value = csrf(api, client, &nonce);
    let flags = if api.config.origin.starts_with("https:") {
        "Secure; Path=/"
    } else {
        "Path=/"
    };
    let name = if api.config.origin.starts_with("https:") {
        "__Host-portal-xsrf"
    } else {
        "local_portal_xsrf"
    };
    r.headers_mut().append(
        "set-cookie",
        format!("{name}={value}; SameSite=Strict; {flags}; Max-Age=900")
            .parse()
            .map_err(|_| Error::Unavailable)?,
    );
    Ok(())
}
fn device(ua: String) -> String {
    let os = ["Android", "iPhone", "iPad", "Windows", "Macintosh", "Linux"]
        .into_iter()
        .find(|k| ua.contains(k))
        .unwrap_or("Browser");
    let browser = ["Edg", "Firefox", "Chrome", "Safari"]
        .into_iter()
        .find(|k| ua.contains(k))
        .unwrap_or("");
    format!("{os} {browser}")
}
fn validate(api: &Portal, req: &Request, peer: SocketAddr) -> Result<Client> {
    let h = req.headers();
    let raw = cookie(h, session_name(api));
    let client = Client {
        digest: auth::digest(&api.config.key, &raw),
        source: peer.ip().to_string(),
        device: device(value(h, "user-agent")),
    };
    if matches!(*req.method(), Method::POST | Method::PATCH | Method::PUT) {
        if !api.config.writes {
            return Err(Error::Unavailable);
        }
        if value(h, "origin") != api.config.origin
            || value(h, "content-type").split(';').next() != Some("application/json")
        {
            return Err(Error::Denied);
        }
        let token = value(h, "x-portal-csrf");
        let nonce = token.split_once('.').ok_or(Error::Denied)?.0;
        let time = nonce
            .split_once('-')
            .and_then(|(t, _)| t.parse::<i64>().ok())
            .ok_or(Error::Denied)?;
        if Utc::now().timestamp().abs_diff(time) > 900
            || !bool::from(csrf(api, &client, nonce).as_bytes().ct_eq(token.as_bytes()))
        {
            return Err(Error::Denied);
        }
    }
    Ok(client)
}
pub(crate) async fn guard(
    State(api): State<Portal>,
    ConnectInfo(peer): ConnectInfo<SocketAddr>,
    mut req: Request,
    next: Next,
) -> Response {
    let work = async {
        let client = validate(&api, &req, peer)?;
        if matches!(*req.method(), Method::POST | Method::PATCH | Method::PUT) {
            auth::limit(&api, &format!("ip:{}", client.source), 60, 120).await?;
            if req.uri().path().starts_with("/me/mfa") || req.uri().path() == "/me/password" {
                auth::limit(
                    &api,
                    &format!("factor:{}", HEXLOWER.encode(&client.digest)),
                    300,
                    10,
                )
                .await?;
            }
        }
        req.extensions_mut().insert(client);
        Ok::<_, Error>(next.run(req).await)
    };
    let mut r = work.await.into_response();
    if matches!(r.status().as_u16(), 400 | 413 | 415 | 422)
        && !r
            .headers()
            .get("content-type")
            .is_some_and(|h| h == "application/json")
    {
        r = Error::Invalid.into_response()
    }
    r.headers_mut()
        .insert("cache-control", "private, no-store".parse().unwrap());
    r.headers_mut()
        .insert("x-content-type-options", "nosniff".parse().unwrap());
    r.headers_mut()
        .insert("x-request-id", Uuid::new_v4().to_string().parse().unwrap());
    r
}
