use crate::domain::*;
use serde::{Deserialize, Serialize};
#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub(super) struct Checkout {
    kind: String,
    source: Option<String>,
    sku_id: Option<Uuid>,
    service_id: Option<Uuid>,
    quantity: Option<u32>,
    revision: Option<i64>,
    version: Option<String>,
    minor: Option<String>,
    expected_total: String,
    wallet: String,
    channel: String,
    asset: Option<String>,
    network: Option<String>,
}
impl Checkout {
    pub(super) fn validate(&self) -> Result<()> {
        let cart = self.source.as_deref() == Some("cart");
        let valid = match self.kind.as_str() {
            "topup" => {
                !cart
                    && self.minor.as_ref() == Some(&self.expected_total)
                    && self.wallet == "0"
                    && self.channel != "balance"
            }
            "purchase" if cart => self.version.is_some() && self.sku_id.is_none(),
            "purchase" | "renew" => {
                !cart
                    && self.sku_id.is_some()
                    && self.revision.is_some()
                    && self.quantity.is_some_and(|q| q > 0)
                    && (self.kind != "renew"
                        || self.service_id.is_some() && self.quantity == Some(1))
            }
            _ => false,
        };
        if !valid
            || self.expected_total.is_empty()
            || !self.expected_total.bytes().all(|b| b.is_ascii_digit())
            || self
                .expected_total
                .parse::<i64>()
                .ok()
                .is_none_or(|n| n < 1)
        {
            return Err(Error::Invalid);
        }
        Ok(())
    }
}
