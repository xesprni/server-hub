use axum::{
    Json,
    http::{HeaderMap, StatusCode},
    response::{IntoResponse, Response},
};
pub use serde_json::{Value as V, json};
pub use shared::{hash, id, now};
pub use sqlx::{PgPool, Row, postgres::PgRow};
pub type Result<T> = std::result::Result<T, Error>;
pub type Db<'a> = &'a mut sqlx::PgConnection;
#[derive(Debug)]
pub struct Error(pub StatusCode, pub &'static str);
pub const BAD: Error = Error(StatusCode::BAD_REQUEST, "invalid request");
pub const DENY: Error = Error(StatusCode::FORBIDDEN, "permission denied");
pub const AUTH: Error = Error(StatusCode::UNAUTHORIZED, "invalid credential");
pub const CONFLICT: Error = Error(StatusCode::CONFLICT, "state changed, refresh and retry");
pub const MISSING: Error = Error(StatusCode::NOT_FOUND, "not found");
pub const DOWN: Error = Error(StatusCode::SERVICE_UNAVAILABLE, "service unavailable");
impl From<sqlx::Error> for Error {
    fn from(e: sqlx::Error) -> Self {
        match e {
            sqlx::Error::RowNotFound => MISSING,
            sqlx::Error::Database(ref d) if d.is_unique_violation() => CONFLICT,
            sqlx::Error::Database(ref d)
                if d.is_foreign_key_violation() || d.is_check_violation() =>
            {
                BAD
            }
            _ => {
                eprintln!(
                    "database error class {:?}",
                    e.as_database_error().and_then(|x| x.code())
                );
                DOWN
            }
        }
    }
}
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({"error":self.1}))).into_response()
    }
}
pub fn token() -> String {
    format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    )
}
pub fn bearer(headers: &HeaderMap) -> Result<&str> {
    headers
        .get("Authorization")
        .and_then(|h| h.to_str().ok())
        .and_then(|s| s.strip_prefix("Bearer "))
        .filter(|s| (32..=256).contains(&s.len()))
        .ok_or(AUTH)
}
pub fn string<'a>(v: &'a V, k: &str) -> Result<&'a str> {
    v[k].as_str()
        .filter(|s| !s.trim().is_empty() && s.len() <= 512 && !s.contains(char::is_control))
        .ok_or(BAD)
}
pub fn key<'a>(v: &'a V, k: &str) -> Result<&'a str> {
    string(v, k).and_then(|s| if id(s) { Ok(s) } else { Err(BAD) })
}
pub fn num(v: &V, k: &str) -> Result<i64> {
    v[k].as_i64().filter(|i| *i >= 0).ok_or(BAD)
}
pub fn names(v: &V, k: &str) -> Result<Vec<String>> {
    let l: Vec<String> = serde_json::from_value(v[k].clone()).map_err(|_| BAD)?;
    if l.len() > 100 || !l.iter().all(|s| id(s)) {
        return Err(BAD);
    }
    Ok(l)
}
pub fn setting(k: &str, default: i64) -> i64 {
    std::env::var(k)
        .ok()
        .and_then(|n| n.parse().ok())
        .filter(|n| *n > 0)
        .unwrap_or(default)
}
pub async fn rows(
    q: sqlx::query::Query<'_, sqlx::Postgres, sqlx::postgres::PgArguments>,
    db: Db<'_>,
) -> Result<V> {
    Ok(V::Array(
        q.fetch_all(db)
            .await?
            .into_iter()
            .map(|r| r.get::<V, _>(0))
            .collect(),
    ))
}
pub fn ensure(condition: bool, err: Error) -> Result<()> {
    if condition { Ok(()) } else { Err(err) }
}
