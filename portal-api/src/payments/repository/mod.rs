mod entity;
mod jobs;
pub(super) use jobs::*;
pub(super) fn tables() -> Vec<&'static str> {
    entity::names()
}
