use crate::domain::*;
pub struct Mail {
    pub id: String,
    pub event: V,
    pub attempt: i32,
}

pub(crate) mod metrics;
pub(crate) mod rollup;
