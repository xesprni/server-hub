mod command;
use crate::{domain::*, i18n};
use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
pub(crate) use command::command;
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let (code, status) = i18n::code(self);
        let id = Uuid::new_v4();
        let mut r = (
            StatusCode::from_u16(status).unwrap(),
            Json(json!({"code":code,"params":{},"request_id":id})),
        )
            .into_response();
        r.headers_mut()
            .insert("x-request-id", id.to_string().parse().unwrap());
        if self == Error::Rate {
            r.headers_mut().insert("retry-after", "60".parse().unwrap());
        }
        r
    }
}
