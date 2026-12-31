use crate::domain::*;
pub(super) struct Offer {
    pub slug: String,
    pub translations: V,
    pub revision: i64,
    pub scene: String,
    pub featured: bool,
    pub quota_gb: i32,
    pub period_days: i32,
    pub devices: i32,
    pub mbps: i32,
    pub clients: String,
    pub regions: String,
    pub routing: bool,
    pub prices: V,
}
