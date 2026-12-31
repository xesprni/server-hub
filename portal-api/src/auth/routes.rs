use super::presenter as controller;
use super::{
    domain::Credentials,
    factors::{self, Change},
    service,
    sessions::{self, Remove},
};
use crate::{domain::*, service::Portal};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post},
};
type Api = State<Portal>;
type Who = Extension<Client>;
pub(crate) fn routes() -> Router<Portal> {
    Router::new()
        .route("/auth/context", get(context))
        .route("/auth/register", post(register))
        .route("/auth/verifications", post(resend))
        .route("/auth/verifications/confirm", post(verify))
        .route("/auth/recovery", post(recover))
        .route("/auth/recovery/confirm", post(reset))
        .route("/auth/login", post(login))
        .route("/auth/logout", post(logout))
        .route("/me/password", post(password))
        .route("/me/sessions", get(devices))
        .route("/me/sessions/{id}/revoke", post(revoke))
        .route("/me/sessions/revoke-others", post(others))
        .route("/me/mfa/enroll", post(enroll))
        .route("/me/mfa/confirm", post(confirm))
        .route("/me/mfa/disable", post(disable))
}
async fn context(State(api): Api, Extension(client): Who) -> Result<Response> {
    let profile = match sessions::profile(&api, &client).await {
        Ok(p) => Some(p),
        Err(Error::Unauthorized) => None,
        Err(e) => return Err(e),
    };
    let mut r = Json(json!({"profile":profile})).into_response();
    controller::challenge(&api, &client, &mut r)?;
    Ok(r)
}
async fn register(State(api): Api, Json(input): Json<Credentials>) -> Result<StatusCode> {
    service::send(&api, input, "verify", true).await?;
    Ok(StatusCode::ACCEPTED)
}
async fn resend(State(api): Api, Json(input): Json<Credentials>) -> Result<StatusCode> {
    service::send(&api, input, "verify", false).await?;
    Ok(StatusCode::ACCEPTED)
}
async fn recover(State(api): Api, Json(input): Json<Credentials>) -> Result<StatusCode> {
    service::send(&api, input, "reset", false).await?;
    Ok(StatusCode::ACCEPTED)
}
async fn verify(State(api): Api, Json(input): Json<Credentials>) -> Result<StatusCode> {
    service::confirm(&api, input, "verify").await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn reset(State(api): Api, Json(input): Json<Credentials>) -> Result<StatusCode> {
    service::confirm(&api, input, "reset").await?;
    Ok(StatusCode::NO_CONTENT)
}
async fn login(
    State(api): Api,
    Extension(client): Who,
    Json(input): Json<Credentials>,
) -> Result<Response> {
    let (p, raw) = service::login(&api, input, client).await?;
    let mut r = Json(p).into_response();
    controller::set_session(&api, &mut r, &raw)?;
    Ok(r)
}
async fn devices(State(api): Api, Extension(client): Who) -> Result<Json<V>> {
    sessions::list(&api, client).await.map(Json)
}
async fn remove(api: Portal, client: Client, which: Remove) -> Result<Response> {
    let mut r = StatusCode::NO_CONTENT.into_response();
    if sessions::revoke(&api, client, which).await? {
        controller::set_session(&api, &mut r, "")?
    }
    Ok(r)
}
async fn revoke(State(api): Api, Extension(client): Who, Path(id): Path<Uuid>) -> Result<Response> {
    remove(api, client, Remove::One(id)).await
}
async fn others(State(api): Api, Extension(client): Who) -> Result<Response> {
    remove(api, client, Remove::Others).await
}
async fn logout(State(api): Api, Extension(client): Who) -> Result<Response> {
    remove(api, client, Remove::Current).await
}
async fn factor(
    api: Portal,
    mut client: Client,
    input: Credentials,
    op: Change,
) -> Result<Response> {
    let outcome = factors::change(&api, &client, input, op).await?;
    let mut response = Json(outcome.payload).into_response();
    if let Some(raw) = outcome.renewed {
        controller::set_session(&api, &mut response, &raw)?;
        client.digest = super::digest(&api.config.key, &raw);
        controller::challenge(&api, &client, &mut response)?;
    }
    Ok(response)
}
async fn enroll(
    State(api): Api,
    Extension(client): Who,
    Json(input): Json<Credentials>,
) -> Result<Response> {
    factor(api, client, input, Change::Enroll).await
}
async fn confirm(
    State(api): Api,
    Extension(client): Who,
    Json(input): Json<Credentials>,
) -> Result<Response> {
    factor(api, client, input, Change::Confirm).await
}
async fn disable(
    State(api): Api,
    Extension(client): Who,
    Json(input): Json<Credentials>,
) -> Result<Response> {
    factor(api, client, input, Change::Disable).await
}
async fn password(
    State(api): Api,
    Extension(client): Who,
    Json(input): Json<Credentials>,
) -> Result<Response> {
    factors::change(&api, &client, input, Change::Password).await?;
    let mut r = StatusCode::NO_CONTENT.into_response();
    controller::set_session(&api, &mut r, "")?;
    Ok(r)
}
