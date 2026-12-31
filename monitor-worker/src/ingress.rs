use futures_util::StreamExt;
use sha2::{Digest, Sha256};
use subtle::ConstantTimeEq;
use worker::wasm_bindgen::prelude::wasm_bindgen;
use worker::*;

#[wasm_bindgen]
pub fn same_digest(left: &str, right: &str) -> bool {
    left.len() == 64 && right.len() == 64 && left.as_bytes().ct_eq(right.as_bytes()).into()
}
fn reject(status: u16) -> Result<Response> {
    Response::error("Request refused", status)
}
pub const ROUTES: &[&str] = &[
    "/configure",
    "/settings",
    "/history",
    "/snapshot",
    "/incidents",
    "/ticket",
    "/usage",
    "/sample",
    "/live",
    "/revoke-live",
];
#[event(fetch)]
pub async fn fetch(mut req: Request, env: Env, _ctx: Context) -> Result<Response> {
    let url = req.url()?;
    let path = url.path();
    if !ROUTES.contains(&path) {
        return reject(404);
    }
    if let Some(origin) = req.headers().get("Origin")?
        && env.var("CONSOLE_ORIGIN")?.to_string() != origin
    {
        return reject(403);
    }
    let ns = env.durable_object("FLEET")?;
    let stub = ns.id_from_name("default")?.get_stub()?;
    if path == "/live" {
        if req.method() != Method::Get {
            return reject(405);
        }
        return match stub.fetch_with_request(req).await {
            Ok(r) => Ok(r),
            Err(_) => reject(503),
        };
    }
    if req.method() != Method::Post {
        return reject(405);
    }
    let auth = req.headers().get("Authorization")?.unwrap_or_default();
    let Some(token) = auth
        .strip_prefix("Bearer ")
        .filter(|s| !s.is_empty() && !s.contains(char::is_whitespace))
    else {
        return reject(401);
    };
    let digest = Sha256::digest(token.as_bytes());
    if path != "/sample" {
        let secret = env.secret("CONTROL_KEY")?.to_string();
        if secret.len() < 32 || !bool::from(digest.ct_eq(&Sha256::digest(secret.as_bytes()))) {
            return reject(401);
        }
    }
    let len = req.headers().get("Content-Length")?;
    let check = crate::limits::length_status(len.as_deref());
    if check != 200 {
        return reject(check);
    }
    let mut body = Vec::new();
    let Ok(mut stream) = req.stream() else {
        return reject(400);
    };
    while let Some(part) = stream.next().await {
        let Ok(bytes) = part else { return reject(400) };
        if bytes.len() > 65536 - body.len() {
            return reject(413);
        }
        body.extend_from_slice(&bytes);
    }
    if !crate::limits::allowed_length(len.as_deref(), body.len()) {
        return reject(400);
    }
    let headers = Headers::new();
    headers.set("Content-Type", "application/json")?;
    if path == "/sample" {
        headers.set("X-Sample-Digest", &format!("{digest:x}"))?;
    }
    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(headers)
        .with_body(Some(js_sys::Uint8Array::from(body.as_slice()).into()));
    let internal = Request::new_with_init(url.as_str(), &init)?;
    match stub.fetch_with_request(internal).await {
        Ok(r) => Ok(r),
        Err(_) => reject(503),
    }
}
