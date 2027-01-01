use crate::{auth, domain::*, service::Portal};
use axum::{
    extract::{ConnectInfo, Request, State},
    http::{HeaderMap, Method},
    middleware::Next,
    response::{IntoResponse, Response},
};
use chrono::Utc;
use data_encoding::HEXLOWER;
use std::net::SocketAddr;
use subtle::ConstantTimeEq;
fn value(h: &HeaderMap, k: &str) -> String {
    h.get(k)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned()
}
fn cookie(h: &HeaderMap, k: &str) -> String {
    let mut matches = h
        .get_all("cookie")
        .iter()
        .filter_map(|v| v.to_str().ok())
        .flat_map(|line| line.split(';'))
        .filter_map(|s| s.trim().split_once('='))
        .filter(|(n, _)| *n == k);
    let first = matches.next().map(|(_, v)| v).unwrap_or_default();
    if matches.next().is_some() {
        String::new()
    } else {
        first.to_owned()
    }
}
fn write(method: &Method) -> bool {
    // An extension verb with no Axum MethodFilter can only reach the 405
    // fallback. Preserve its Allow header without spending a write permit.
    axum::routing::MethodFilter::try_from(method.clone()).is_ok()
        && !matches!(*method, Method::GET | Method::HEAD | Method::OPTIONS)
}
fn session_name(api: &Portal) -> String {
    if api.config.origin.starts_with("https:") {
        "__Host-portal".into()
    } else {
        // Browsers share cookies across loopback ports. Keep labs independent.
        format!(
            "local_portal_{}",
            api.config.origin.rsplit(':').next().unwrap_or_default()
        )
    }
}
fn challenge_name(api: &Portal) -> String {
    format!("{}-xsrf", session_name(api))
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
    let name = challenge_name(api);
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
    let raw = cookie(h, &session_name(api));
    let client = Client {
        passive: !write(req.method()) && value(h, "x-portal-poll") == "1",
        digest: auth::digest(&api.config.key, &raw),
        proof: auth::signature(&api.config.key, "shop", &raw),
        source: api
            .config
            .proxy
            .client(
                peer.ip(),
                h.get_all(&api.config.proxy.header)
                    .iter()
                    .map(|v| v.as_bytes()),
            )
            .to_string(),
        device: device(value(h, "user-agent")),
    };
    if write(req.method()) {
        if !api.config.writes {
            return Err(Error::Unavailable);
        }
        if value(h, "origin") != api.config.origin
            || !value(h, "content-type")
                .split(';')
                .next()
                .is_some_and(|s| s.trim().eq_ignore_ascii_case("application/json"))
        {
            return Err(Error::Denied);
        }
        let token = value(h, "x-portal-csrf");
        let challenge = cookie(h, &challenge_name(api));
        if !bool::from(token.as_bytes().ct_eq(challenge.as_bytes())) {
            return Err(Error::Denied);
        }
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
        if write(req.method()) {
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
        .entry("x-request-id")
        .or_insert_with(|| Uuid::new_v4().to_string().parse().unwrap());
    r
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn multiple_cookie_fields_and_mutating_methods() {
        let mut h = HeaderMap::new();
        h.append("cookie", "other=1".parse().unwrap());
        h.append("cookie", "unrelated=2; sid=abc==".parse().unwrap());
        assert_eq!(cookie(&h, "sid"), "abc==");
        h.append("cookie", "sid=different".parse().unwrap());
        assert!(cookie(&h, "sid").is_empty());
        assert!(write(&Method::DELETE));
        assert!(!write(&Method::HEAD));
        assert!(!write(&Method::from_bytes(b"UNREGISTERED").unwrap()));
    }
}
