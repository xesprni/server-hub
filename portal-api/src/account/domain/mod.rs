use serde::Deserialize;
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Preferences {
    pub nickname: String,
    pub timezone: String,
    pub locale: String,
    pub revision: i64,
}
