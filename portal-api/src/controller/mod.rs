use crate::{domain::*, i18n};
use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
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
