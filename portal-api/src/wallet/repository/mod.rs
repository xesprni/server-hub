mod entity;
pub(super) fn tables() -> Vec<&'static str> {
    entity::names()
}
